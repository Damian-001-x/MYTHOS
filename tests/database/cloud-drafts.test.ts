import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSampleWorkspace, snapshotEntry } from '../../src/lib/archive';

const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const migrationsDir = new URL('../../supabase/migrations/', import.meta.url);
const migrations = readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => readFileSync(new URL(name, migrationsDir), 'utf8'))
  .join('\n');
let db: PGlite;

async function actAs(id: string, role = 'authenticated') {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  await db.exec(`set role ${role}`);
}
function document() {
  const entry = createSampleWorkspace().entries[0];
  return {
    version: 1,
    scope: 'local-scope',
    entryId: entry.id,
    baseUpdatedAt: entry.updatedAt,
    form: { ...snapshotEntry(entry), title: '', fields: [{ label: '', value: 'unfinished private detail' }] },
    tags: 'unfinished, tags,',
    aliases: 'unfinished alias,',
    savedAt: '2026-12-20T10:15:00.000Z',
  };
}
async function save(doc: unknown, expectedUser = owner) {
  return (
    await db.query<{ result: { id: string; title: string; created_at: string; source_saved_at: string } }>(
      'select public.mythos_save_cloud_draft($1::uuid, $2::jsonb) as result',
      [expectedUser, JSON.stringify(doc)],
    )
  ).rows[0].result;
}
async function list(expectedUser = owner) {
  return (
    await db.query<{ result: Array<{ id: string; title: string }> }>(
      'select public.mythos_list_cloud_drafts($1::uuid) as result',
      [expectedUser],
    )
  ).rows[0].result;
}
async function read(id: string, expectedUser = owner) {
  return (
    await db.query<{ result: unknown }>(
      'select public.mythos_read_cloud_draft($1::uuid,$2::uuid) as result',
      [expectedUser, id],
    )
  ).rows[0].result;
}
async function remove(id: string, expectedUser = owner) {
  await db.query('select public.mythos_delete_cloud_draft($1::uuid,$2::uuid)', [expectedUser, id]);
}

describe('private explicit cloud draft recovery', () => {
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      create role anon; create role authenticated; create role service_role; create schema auth;
      create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz,
        banned_until timestamptz, created_at timestamptz default now(), last_sign_in_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth to authenticated, anon;
      grant execute on function auth.uid() to authenticated, anon;
      insert into auth.users(id,email,email_confirmed_at) values
        ('${owner}', 'owner@example.invalid', now()), ('${other}', 'other@example.invalid', now());
    `);
    await db.exec(migrations);
  }, 30_000);
  beforeEach(async () => {
    await db.exec(
      'reset role; truncate public.mythos_cloud_drafts, public.mythos_cloud_draft_owners; update auth.users set banned_until = null;',
    );
  });
  afterAll(async () => {
    await db?.close();
  });

  it('stores an incomplete recovery copy separately and returns only metadata in listings', async () => {
    await actAs(owner);
    const draft = document();
    const first = await save(draft);
    const second = await save({ ...draft, form: { ...draft.form, title: 'A second copy' } });
    expect(first.id).not.toBe(second.id);
    expect(first).toMatchObject({ title: '', source_saved_at: draft.savedAt });
    expect(await read(first.id)).toEqual(draft);
    const items = await list();
    expect(items).toHaveLength(2);
    expect(JSON.stringify(items)).not.toContain('unfinished private detail');
    expect(JSON.stringify(items)).not.toContain('local-scope');
    await remove(first.id);
    expect(await read(first.id)).toBeNull();
    expect(await read(second.id)).not.toBeNull();
  });

  it('isolates accounts, rejects session changes and suspended users, and denies direct table access', async () => {
    await actAs(owner);
    const saved = await save(document());
    await expect(db.query('select * from public.mythos_cloud_drafts')).rejects.toThrow(/permission denied/);
    await actAs(other);
    expect(await list(other)).toEqual([]);
    expect(await read(saved.id, other)).toBeNull();
    await expect(remove(saved.id, other)).rejects.toThrow(/access denied/);
    await expect(save(document(), owner)).rejects.toThrow(/changed/);
    await expect(list(owner)).rejects.toThrow(/changed/);
    await db.exec('reset role');
    await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1::uuid", [
      owner,
    ]);
    await actAs(owner);
    await expect(list()).rejects.toThrow(/suspended/);
    await expect(read(saved.id)).rejects.toThrow(/suspended/);
    await expect(remove(saved.id)).rejects.toThrow(/suspended/);
    await actAs('', 'anon');
    await expect(db.query('select public.mythos_list_cloud_drafts($1::uuid)', [owner])).rejects.toThrow(
      /permission denied/,
    );
  });

  it('rejects invalid or oversized payloads without modifying other drafts and caps copies per account', async () => {
    await actAs(owner);
    const valid = document();
    const saved = await save(valid);
    await expect(save({ ...valid, version: 2 })).rejects.toThrow(/Invalid draft/);
    await expect(
      save({ ...valid, form: { ...valid.form, image: 'https://example.invalid/image' } }),
    ).rejects.toThrow(/Invalid draft/);
    await expect(save({ ...valid, form: { ...valid.form, title: '😀'.repeat(61) } })).rejects.toThrow(
      /Invalid draft/,
    );
    await expect(save({ ...valid, form: { ...valid.form, summary: '😀'.repeat(251) } })).rejects.toThrow(
      /Invalid draft/,
    );
    await expect(save({ ...valid, form: { ...valid.form, body: '😀'.repeat(25001) } })).rejects.toThrow(
      /Invalid draft/,
    );
    await expect(
      save({ ...valid, form: { ...valid.form, fields: [{ label: '', value: '😀'.repeat(1001) }] } }),
    ).rejects.toThrow(/Invalid draft/);
    await expect(save({ ...valid, form: { ...valid.form, aliases: ['\u00a0'] } })).rejects.toThrow(
      /Invalid draft/,
    );
    await expect(save({ ...valid, form: { ...valid.form, body: 'x'.repeat(2_000_000) } })).rejects.toThrow(
      /exceeds 2 MB/,
    );
    expect(await read(saved.id)).toEqual(valid);
    for (let index = 1; index < 20; index += 1) await save(valid);
    expect(await list()).toHaveLength(20);
    await expect(save(valid)).rejects.toThrow(/at most 20/);
    expect(await list()).toHaveLength(20);
    await remove(saved.id);
    await save(valid);
    expect(await list()).toHaveLength(20);
  });
});
