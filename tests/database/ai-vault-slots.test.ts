import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const admin = '33333333-3333-4333-8333-333333333333';
const owner = '11111111-1111-4111-8111-111111111111';
const migrationsDir = new URL('../../supabase/migrations/', import.meta.url);
const migrations = readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => readFileSync(new URL(name, migrationsDir), 'utf8'))
  .join('\n');
let db: PGlite;

async function actAs(id: string) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  await db.exec('set role authenticated');
}

// PGlite does not have Supabase Vault. This test double exercises privileges,
// transactions, and function behavior, not Vault's encryption or hosted setup.
describe('write-only AI provider slots', () => {
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      create role anon; create role authenticated; create role service_role; create schema auth;
      create table auth.users (
        id uuid primary key, email text, email_confirmed_at timestamptz,
        banned_until timestamptz, created_at timestamptz default now(), last_sign_in_at timestamptz
      );
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth to authenticated, anon;
      grant execute on function auth.uid() to authenticated, anon;
      insert into auth.users(id,email,email_confirmed_at) values
        ('${admin}', 'omnigodxgamez@gmail.com', now()),
        ('${owner}', 'owner@example.invalid', now());
      create schema vault;
      create table vault.secrets (id uuid primary key default gen_random_uuid(), value text not null);
      create view vault.decrypted_secrets as select id, value as decrypted_secret from vault.secrets;
      create function vault.create_secret(text, text, text, uuid) returns uuid language plpgsql as $$
      declare result uuid; begin
        insert into vault.secrets(value) values ($1) returning id into result; return result;
      end $$;
      create function vault.update_secret(uuid, text, text, text, uuid) returns void language plpgsql as $$
      begin update vault.secrets set value = $2 where id = $1; end $$;
    `);
    await db.exec(migrations);
  }, 30_000);
  beforeEach(async () => {
    await db.exec(`
      reset role;
      update public.mythos_ai_provider_slots set secret_id = null, model = null, alternate_model = null;
      delete from vault.secrets;
      truncate public.mythos_admin_audit restart identity;
      update auth.users set email_confirmed_at = now(), banned_until = null;
    `);
  });
  afterAll(async () => {
    await db?.close();
  });

  it('denies anonymous and non-administrative writes and never exposes the worker read function', async () => {
    await db.exec('set role anon');
    await expect(db.query('select public.mythos_ai_slot_status()')).rejects.toThrow(/permission denied/);
    await expect(db.query("select public.mythos_server_read_ai_slot('gemini-primary')")).rejects.toThrow(
      /permission denied/,
    );
    await actAs(owner);
    await expect(
      db.query("select public.mythos_admin_save_ai_slot('gemini','test-private-value','gemini-test',null)"),
    ).rejects.toThrow(/access denied/);
    await expect(db.query("select public.mythos_admin_remove_ai_slot('gemini')")).rejects.toThrow(
      /access denied/,
    );
    await expect(db.query('select * from public.mythos_ai_provider_slots')).rejects.toThrow(
      /permission denied/,
    );
    await expect(db.query('select * from vault.decrypted_secrets')).rejects.toThrow(/permission denied/);
    await expect(db.query("select public.mythos_server_read_ai_slot('gemini-primary')")).rejects.toThrow(
      /permission denied/,
    );
    const status = (
      await db.query<{ result: Record<string, unknown> }>('select public.mythos_ai_availability() as result')
    ).rows[0].result;
    expect(status.slots).toMatchObject({ gemini: { has_key: false, model: null } });
    expect(JSON.stringify(status)).not.toContain('secret_id');
  });

  it('creates, updates, rotates and removes only the selected slot, with no keys in user-visible output or audit', async () => {
    await actAs(admin);
    const saved = await db.query<{ result: unknown }>(
      'select public.mythos_admin_save_ai_slot($1,$2,$3,$4) as result',
      ['gemini', 'test-private-value-one', 'gemini-example', 'gemini-alternate'],
    );
    expect(saved.rows[0].result).toEqual({ provider: 'gemini', has_key: true });
    await db.query('select public.mythos_admin_save_ai_slot($1,$2,$3,$4)', [
      'openai',
      'test-private-value-two',
      'gpt-example',
      null,
    ]);
    await actAs(owner);
    const status = (await db.query<{ result: unknown }>('select public.mythos_ai_slot_status() as result'))
      .rows[0].result;
    expect(status).toMatchObject({
      gemini: { has_key: true, model: 'gemini-example', alternate_model: 'gemini-alternate' },
      openai: { has_key: true, model: 'gpt-example', alternate_model: null },
    });
    expect(JSON.stringify(status)).not.toMatch(/test-private|secret_id/);
    await actAs(admin);
    await db.query('select public.mythos_admin_save_ai_slot($1,$2,$3,$4)', [
      'gemini',
      null,
      'gemini-updated',
      null,
    ]);
    await db.exec('reset role; set role service_role');
    expect(
      (
        await db.query<{ result: unknown }>(
          "select public.mythos_server_read_ai_slot('gemini-primary') as result",
        )
      ).rows[0].result,
    ).toEqual({ provider: 'gemini', model: 'gemini-updated', key: 'test-private-value-one' });
    expect(
      (
        await db.query<{ result: unknown }>(
          "select public.mythos_server_read_ai_slot('gemini-alternate') as result",
        )
      ).rows[0].result,
    ).toBeNull();
    await actAs(admin);
    await db.query('select public.mythos_admin_save_ai_slot($1,$2,$3,$4)', [
      'gemini',
      'test-private-value-rotated',
      'gemini-updated',
      null,
    ]);
    const overview = (await db.query<{ result: unknown }>('select public.mythos_admin_overview() as result'))
      .rows[0].result;
    expect(JSON.stringify(overview)).not.toMatch(/test-private|secret_id/);
    expect(await db.query("select public.mythos_admin_remove_ai_slot('gemini') as removed")).toMatchObject({
      rows: [{ removed: true }],
    });
    expect(await db.query("select public.mythos_admin_remove_ai_slot('gemini') as removed")).toMatchObject({
      rows: [{ removed: false }],
    });
    await db.exec('reset role; set role service_role');
    expect(
      (
        await db.query<{ result: unknown }>(
          "select public.mythos_server_read_ai_slot('gemini-primary') as result",
        )
      ).rows[0].result,
    ).toBeNull();
    expect(
      (await db.query<{ result: unknown }>("select public.mythos_server_read_ai_slot('openai') as result"))
        .rows[0].result,
    ).toEqual({ provider: 'openai', model: 'gpt-example', key: 'test-private-value-two' });
    await db.exec('reset role');
    expect((await db.query('select id from vault.secrets')).rows).toHaveLength(1);
  });

  it('rejects unsafe inputs and unconfirmed or banned administrators without mutating secrets', async () => {
    await actAs(admin);
    for (const params of [
      ['gemini', null, 'gemini-valid', null],
      ['gemini', 'test\r\nheader', 'gemini-valid', null],
      ['gemini', 'test-private-key', '../unsafe', null],
      ['gemini', 'test-private-key', 'gemini-valid', 'gemini-x?url=bad'],
      ['openai', 'test-private-key', 'sk-accidentally-pasted-key', null],
      ['openai', 'test-private-key', 'gpt-valid', 'gemini-not-allowed'],
      ['unknown', 'test-private-key', 'gpt-valid', null],
    ]) {
      await expect(
        db.query('select public.mythos_admin_save_ai_slot($1,$2,$3,$4)', params),
      ).rejects.toThrow();
    }
    await db.exec('reset role');
    expect((await db.query('select id from vault.secrets')).rows).toHaveLength(0);
    await db.query('update auth.users set email_confirmed_at = null where id = $1::uuid', [admin]);
    await actAs(admin);
    await expect(
      db.query("select public.mythos_admin_save_ai_slot('gemini','test-private-key','gemini-valid',null)"),
    ).rejects.toThrow(/access denied/);
    await db.exec('reset role');
    await db.query(
      "update auth.users set email_confirmed_at = now(), banned_until = now() + interval '1 day' where id = $1::uuid",
      [admin],
    );
    await actAs(admin);
    await expect(db.query('select public.mythos_ai_slot_status()')).rejects.toThrow(/confirmed account/);
  });
});
