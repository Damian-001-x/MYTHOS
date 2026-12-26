import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const admin = '33333333-3333-4333-8333-333333333333';
const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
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

describe('multi-provider administration and AI limits', () => {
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
        ('${owner}', 'private-owner@example.invalid', now()),
        ('${other}', 'other@example.invalid', now());
    `);
    await db.exec(migrations);
  }, 30000);
  beforeEach(async () => {
    await db.exec(`
      reset role;
      truncate public.mythos_ai_usage, public.mythos_ai_budget, public.mythos_admin_audit restart identity;
      update public.mythos_admin_controls set ai_enabled = true, ai_account_limit = 10, ai_global_limit = 100,
        gemini_enabled = true, openai_enabled = true, anthropic_enabled = true where singleton;
      update auth.users set email_confirmed_at = now(), banned_until = null;
    `);
  });
  afterAll(async () => {
    await db?.close();
  });

  it('restricts policy changes and the internal overview to the confirmed administrator', async () => {
    await actAs(owner);
    await expect(db.query('select public.mythos_admin_set_ai_limits(1, 5)')).rejects.toThrow(/access denied/);
    await expect(db.query("select public.mythos_admin_set_ai_provider('gemini', false)")).rejects.toThrow(
      /access denied/,
    );
    await expect(db.query('select public.mythos_admin_overview_v1_internal()')).rejects.toThrow(
      /permission denied/,
    );
    await expect(db.query('update public.mythos_admin_controls set ai_global_limit = 100')).rejects.toThrow(
      /permission denied/,
    );
    const availability = await db.query<{
      result: { account_limit: number; providers: Record<string, boolean> };
    }>('select public.mythos_ai_availability() as result');
    expect(availability.rows[0].result).toMatchObject({
      account_limit: 10,
      providers: { gemini: true, openai: true, anthropic: true },
    });
    await db.exec('reset role');
    await db.query('update auth.users set email_confirmed_at = null where id = $1::uuid', [admin]);
    await actAs(admin);
    await expect(db.query('select public.mythos_ai_availability()')).rejects.toThrow(/confirmed account/);
    await expect(db.query('select public.mythos_admin_set_ai_limits(1, 5)')).rejects.toThrow(/access denied/);
    await db.exec('reset role; set role anon');
    await expect(db.query('select public.mythos_ai_availability()')).rejects.toThrow(/permission denied/);
  });

  it('validates and audits provider switches, including claims from the old OpenAI-only endpoint', async () => {
    await actAs(admin);
    await expect(db.query("select public.mythos_admin_set_ai_provider('unknown', true)")).rejects.toThrow(
      /valid AI provider/,
    );
    await expect(db.query("select public.mythos_admin_set_ai_provider('gemini', null)")).rejects.toThrow(
      /valid AI provider/,
    );
    expect(
      (
        await db.query<{ enabled: boolean }>(
          "select public.mythos_admin_set_ai_provider('openai', false) as enabled",
        )
      ).rows[0].enabled,
    ).toBe(false);
    await db.query("select public.mythos_admin_set_ai_provider('openai', false)"); // no-op: no extra audit
    await actAs(owner);
    await expect(db.query('select public.mythos_claim_ai_request()')).rejects.toThrow(/provider is paused/);
    await expect(db.query("select public.mythos_claim_ai_request_for_provider('openai')")).rejects.toThrow(
      /provider is paused/,
    );
    await expect(
      db.query("select public.mythos_claim_ai_request_for_provider('https://bad.invalid')"),
    ).rejects.toThrow(/Invalid AI provider/);
    const gemini = await db.query<{ result: { remaining: number } }>(
      "select public.mythos_claim_ai_request_for_provider('gemini') as result",
    );
    expect(gemini.rows[0].result.remaining).toBe(9);
    await actAs(admin);
    const overview = await db.query<{
      result: {
        ai_providers: Record<string, boolean>;
        recent_actions: { action: string; details: object }[];
      };
    }>('select public.mythos_admin_overview() as result');
    expect(overview.rows[0].result.ai_providers).toEqual({ gemini: true, openai: false, anthropic: true });
    expect(overview.rows[0].result.recent_actions).toMatchObject([
      { action: 'disable_ai_provider', details: { provider: 'openai' } },
    ]);
    expect(overview.rows[0].result.recent_actions).toHaveLength(1);
  });

  it('enforces lowered per-account and global limits across providers without counting rejected claims', async () => {
    await actAs(admin);
    for (const pair of [
      [0, 100],
      [11, 100],
      [1, 101],
      [3, 2],
    ]) {
      await expect(db.query('select public.mythos_admin_set_ai_limits($1, $2)', pair)).rejects.toThrow(
        /AI limits/,
      );
    }
    await db.query('select public.mythos_admin_set_ai_limits(2, 3)');
    await actAs(owner);
    expect(
      (
        await db.query<{ result: { remaining: number } }>(
          "select public.mythos_claim_ai_request_for_provider('gemini') as result",
        )
      ).rows[0].result.remaining,
    ).toBe(1);
    expect(
      (
        await db.query<{ result: { remaining: number } }>(
          "select public.mythos_claim_ai_request_for_provider('anthropic') as result",
        )
      ).rows[0].result.remaining,
    ).toBe(0);
    await expect(db.query("select public.mythos_claim_ai_request_for_provider('openai')")).rejects.toThrow(
      /daily AI request limit/,
    );
    await actAs(other);
    await db.query("select public.mythos_claim_ai_request_for_provider('gemini')");
    await expect(db.query("select public.mythos_claim_ai_request_for_provider('gemini')")).rejects.toThrow(
      /daily AI budget/,
    );
    await actAs(admin);
    const result = await db.query<{
      result: {
        ai_account_limit: number;
        ai_global_limit: number;
        ai_usage_history: { day: string; requests: number }[];
        recent_actions: { action: string; details: object }[];
      };
    }>('select public.mythos_admin_overview() as result');
    expect(result.rows[0].result).toMatchObject({ ai_account_limit: 2, ai_global_limit: 3 });
    expect(result.rows[0].result.ai_usage_history).toHaveLength(7);
    expect(result.rows[0].result.ai_usage_history.at(-1)?.requests).toBe(3);
    expect(result.rows[0].result.recent_actions).toMatchObject([
      { action: 'update_ai_limits', details: { account_limit: 2, global_limit: 3 } },
    ]);
    expect(JSON.stringify(result.rows[0].result.ai_usage_history)).not.toContain('private-owner');
  });

  it('preserves existing claims when limits are lowered and stops further claims', async () => {
    await actAs(owner);
    for (let i = 0; i < 3; i++)
      await db.query("select public.mythos_claim_ai_request_for_provider('gemini')");
    await actAs(admin);
    await db.query('select public.mythos_admin_set_ai_limits(2, 2)');
    await actAs(other);
    await expect(db.query("select public.mythos_claim_ai_request_for_provider('anthropic')")).rejects.toThrow(
      /daily AI budget/,
    );
    await db.exec('reset role');
    expect(
      (await db.query<{ requests: number }>('select requests from public.mythos_ai_budget')).rows[0].requests,
    ).toBe(3);
  });

  it('does not exceed the account cap when claims are submitted together', async () => {
    await actAs(admin);
    await db.query('select public.mythos_admin_set_ai_limits(2, 10)');
    await actAs(owner);
    const attempts = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        db.query("select public.mythos_claim_ai_request_for_provider('gemini')"),
      ),
    );
    expect(attempts.filter((result) => result.status === 'fulfilled')).toHaveLength(2);
    await db.exec('reset role');
    expect(
      (await db.query<{ requests: number }>('select requests from public.mythos_ai_budget')).rows[0].requests,
    ).toBe(2);
  });
});
