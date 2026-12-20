import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSampleWorkspace, snapshotEntry, updateEntry } from '../../src/lib/archive';

const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const migration = [
  '20261220151936_mythos_schema',
  '20261220152004_mythos_validation',
  '20261220152025_mythos_sync',
  '20261220152831_mythos_delete',
  '20261220160037_mythos_sharing',
]
  .map((name) => readFileSync(new URL(`../../supabase/migrations/${name}.sql`, import.meta.url), 'utf8'))
  .join('\n');
let db: PGlite;
let cloudId: string;
let revision: number;
const archive = createSampleWorkspace();
archive.relationships.push({
  id: 'location-parent',
  sourceId: 'world-02',
  targetId: 'world-01',
  type: 'part of',
});
archive.entries[0] = updateEntry(archive.entries[0], {
  ...snapshotEntry(archive.entries[0]),
  title: 'The first keeper',
});

async function actAs(id: string) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  await db.exec('set role authenticated');
}
async function save(id: string | null, expected: number | null, data: unknown) {
  const result = await db.query<{ result: { id: string; revision: number } }>(
    'select public.mythos_save_universe($1::uuid, $2::bigint, $3::jsonb) as result',
    [id, expected, JSON.stringify(data)],
  );
  return result.rows[0].result;
}

describe('isolated cloud archive SQL', () => {
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      create role anon; create role authenticated; create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth to authenticated, anon;
      grant execute on function auth.uid() to authenticated, anon;
      insert into auth.users(id) values ('${owner}'), ('${other}');
    `);
    await db.exec(migration);
  }, 30000);
  afterAll(async () => {
    await db?.close();
  });

  it('round-trips entries, revisions, collections and links', async () => {
    await actAs(owner);
    const created = await save(null, null, archive);
    cloudId = created.id;
    revision = created.revision;
    expect(revision).toBe(1);
    const read = await db.query<{ result: { workspace: unknown; revision: number } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [cloudId],
    );
    expect(read.rows[0].result.workspace).toEqual(archive);
    expect(read.rows[0].result.revision).toBe(1);
  });

  it('enforces owner isolation and prevents direct writes', async () => {
    await actAs(other);
    const list = await db.query('select id from public.mythos_universes');
    expect(list.rows).toHaveLength(0);
    const entries = await db.query('select id from public.mythos_entries');
    expect(entries.rows).toHaveLength(0);
    await expect(db.query('select public.mythos_read_universe($1::uuid)', [cloudId])).rejects.toThrow(
      /access denied/,
    );
    await expect(save(cloudId, revision, archive)).rejects.toThrow(/access denied/);
    await expect(
      db.query("update public.mythos_universes set name = 'stolen' where id = $1::uuid", [cloudId]),
    ).rejects.toThrow(/permission denied/);
  });

  it('rejects stale updates and leaves the saved version intact', async () => {
    await actAs(owner);
    const next = structuredClone(archive);
    next.universe.name = 'New name';
    const saved = await save(cloudId, revision, next);
    expect(saved.revision).toBe(2);
    await expect(save(cloudId, revision, archive)).rejects.toThrow(/VERSION_CONFLICT/);
    const read = await db.query<{ result: { workspace: typeof archive; revision: number } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [cloudId],
    );
    expect(read.rows[0].result.workspace.universe.name).toBe('New name');
    revision = saved.revision;
  });

  it('rejects malformed and broken archives atomically', async () => {
    await actAs(owner);
    const invalid = structuredClone(archive);
    invalid.entries[0].title = '';
    await expect(save(cloudId, revision, invalid)).rejects.toThrow(/Invalid archive/);
    const broken = structuredClone(archive);
    broken.relationships[0].targetId = 'missing';
    await expect(save(cloudId, revision, broken)).rejects.toThrow(/foreign key/);
    const read = await db.query<{ result: { workspace: typeof archive; revision: number } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [cloudId],
    );
    expect(read.rows[0].result.revision).toBe(revision);
    expect(read.rows[0].result.workspace.universe.name).toBe('New name');
  });
  it('shares only selected fields and entries, with owner-only management and immediate revocation', async () => {
    await actAs(owner);
    const chosen = archive.entries[0];
    const notChosen = archive.entries[1];
    await expect(
      db.query('select public.mythos_create_share($1::uuid, $2::bigint, $3::text[], false, 7)', [
        cloudId,
        revision - 1,
        [chosen.id],
      ]),
    ).rejects.toThrow(/VERSION_CONFLICT/);
    await expect(
      db.query('select public.mythos_create_share($1::uuid, $2::bigint, $3::text[], false, 7)', [
        cloudId,
        revision,
        [chosen.id, 'missing'],
      ]),
    ).rejects.toThrow(/missing, archived/);
    const created = await db.query<{ result: { id: string; entry_count: number } }>(
      'select public.mythos_create_share($1::uuid, $2::bigint, $3::text[], false, 7) as result',
      [cloudId, revision, [chosen.id]],
    );
    const token = created.rows[0].result.id;
    expect(created.rows[0].result.entry_count).toBe(1);
    const ownerList = await db.query<{ result: unknown[] }>(
      'select public.mythos_list_shares($1::uuid) as result',
      [cloudId],
    );
    expect(ownerList.rows[0].result).toHaveLength(1);

    await actAs(other);
    await expect(db.query('select public.mythos_list_shares($1::uuid)', [cloudId])).rejects.toThrow(
      /access denied/,
    );
    await expect(db.query('select public.mythos_revoke_share($1::uuid)', [token])).rejects.toThrow(
      /access denied/,
    );
    await expect(db.query('select * from public.mythos_shares')).rejects.toThrow(/permission denied/);
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub', '', false)");
    await db.exec('set role anon');
    const publicResult = await db.query<{
      result: { name: string; entries: Array<Record<string, unknown>> };
    }>('select public.mythos_read_share($1::uuid) as result', [token]);
    const snapshot = publicResult.rows[0].result;
    expect(snapshot.name).toBe('New name');
    expect(snapshot.entries).toHaveLength(1);
    expect(snapshot.entries[0].title).toBe(chosen.title);
    expect(snapshot.entries[0].image).toBe('');
    expect(snapshot.entries[0]).not.toHaveProperty('revisions');
    expect(snapshot.entries[0]).not.toHaveProperty('favorite');
    expect(JSON.stringify(snapshot)).not.toContain(notChosen.title);
    await expect(db.query('select * from public.mythos_shares')).rejects.toThrow(/permission denied/);
    await expect(db.query('select public.mythos_list_shares($1::uuid)', [cloudId])).rejects.toThrow(
      /permission denied/,
    );

    await actAs(owner);
    await db.query('select public.mythos_revoke_share($1::uuid)', [token]);
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub', '', false)");
    await db.exec('set role anon');
    const revoked = await db.query<{ result: unknown }>(
      'select public.mythos_read_share($1::uuid) as result',
      [token],
    );
    expect(revoked.rows[0].result).toBeNull();
  });
  it('stops serving expired shares and cascades shares when a universe is deleted', async () => {
    await actAs(owner);
    const result = await db.query<{ result: { id: string } }>(
      'select public.mythos_create_share($1::uuid, $2::bigint, $3::text[], true, 1) as result',
      [cloudId, revision, [archive.entries[0].id]],
    );
    const token = result.rows[0].result.id;
    await db.exec('reset role');
    await db.query(
      "update public.mythos_shares set expires_at = now() - interval '1 minute' where id = $1::uuid",
      [token],
    );
    await db.query("select set_config('request.jwt.claim.sub', '', false)");
    await db.exec('set role anon');
    const expired = await db.query<{ result: unknown }>(
      'select public.mythos_read_share($1::uuid) as result',
      [token],
    );
    expect(expired.rows[0].result).toBeNull();
    await actAs(owner);
    await db.query('select public.mythos_delete_universe($1::uuid, $2::bigint)', [cloudId, revision]);
    await db.exec('reset role');
    const remaining = await db.query('select id from public.mythos_shares where id = $1::uuid', [token]);
    expect(remaining.rows).toHaveLength(0);
    // Recreate the universe for the subsequent guarded-deletion checks.
    await actAs(owner);
    const restored = await save(null, null, archive);
    cloudId = restored.id;
    revision = restored.revision;
  });
  it('only deletes an owned universe at the expected revision', async () => {
    await actAs(other);
    await expect(
      db.query('select public.mythos_delete_universe($1::uuid, $2::bigint)', [cloudId, revision]),
    ).rejects.toThrow(/access denied/);
    await actAs(owner);
    await expect(
      db.query('select public.mythos_delete_universe($1::uuid, $2::bigint)', [cloudId, revision - 1]),
    ).rejects.toThrow(/VERSION_CONFLICT/);
    await db.query('select public.mythos_delete_universe($1::uuid, $2::bigint)', [cloudId, revision]);
    expect((await db.query('select id from public.mythos_universes')).rows).toHaveLength(0);
    expect((await db.query('select id from public.mythos_entries')).rows).toHaveLength(0);
  });
});
