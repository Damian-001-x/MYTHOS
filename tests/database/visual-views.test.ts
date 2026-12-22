import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createSampleWorkspace, workspaceSchema } from '../../src/lib/archive';

const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const directory = new URL('../../supabase/migrations/', import.meta.url);
const visualMigration = '20261222092000_mythos_visual_views.sql';
const prior = readdirSync(directory)
  .filter((name) => name.endsWith('.sql') && name < visualMigration)
  .sort()
  .map((name) => readFileSync(new URL(name, directory), 'utf8'))
  .join('\n');
let db: PGlite;
let existing: { id: string; revision: number };

const timeline = {
  id: 'timeline-view',
  name: 'The old era',
  kind: 'timeline' as const,
  direction: 'Reverse chronological' as const,
  era: 'Dawn',
  calendar: 'Lunar',
  tag: 'Starbound',
  relatedId: 'el-01',
};
const graph = {
  id: 'graph-view',
  name: 'Keeper connections',
  kind: 'graph' as const,
  query: 'keeper',
  relationshipType: 'guardian of',
  focusId: 'el-01',
  pinnedIds: ['art-01'],
  expandedIds: ['world-01'],
  hiddenIds: ['fac-01'],
  zoom: 1.5,
  panX: 20,
  panY: -10,
};
function withViews() {
  return { ...createSampleWorkspace(), schemaVersion: 4 as const, visualViews: [timeline, graph] };
}
async function actAs(id: string) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  await db.exec('set role authenticated');
}
async function save(id: string | null, revision: number | null, workspace: unknown) {
  return (
    await db.query<{ result: { id: string; revision: number } }>(
      'select public.mythos_save_universe($1::uuid,$2::bigint,$3::jsonb) as result',
      [id, revision, JSON.stringify(workspace)],
    )
  ).rows[0].result;
}
async function read(id: string) {
  return (
    await db.query<{ result: { revision: number; workspace: Record<string, unknown> } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [id],
    )
  ).rows[0].result;
}

describe('saved timeline and diagram views', () => {
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      create role anon; create role authenticated; create role service_role; create schema auth;
      create table auth.users (
        id uuid primary key, email text, email_confirmed_at timestamptz, banned_until timestamptz,
        created_at timestamptz default now(), last_sign_in_at timestamptz
      );
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth to authenticated, anon;
      grant execute on function auth.uid() to authenticated, anon;
      insert into auth.users(id,email,email_confirmed_at) values
        ('${owner}', 'owner@example.invalid', now()), ('${other}', 'other@example.invalid', now());
    `);
    await db.exec(prior);
    await actAs(owner);
    const before = createSampleWorkspace();
    before.savedViews = [
      {
        id: 'archive-view',
        name: 'Existing view',
        page: 'all',
        query: 'private archive view',
        filterType: 'All types',
        status: 'All statuses',
        tag: '',
        favoritesOnly: false,
        sort: 'Recently edited',
        layout: 'grid',
      },
    ];
    existing = await save(null, null, before);
    await db.exec('reset role');
    await db.exec(readFileSync(new URL(visualMigration, directory), 'utf8'));
  }, 30_000);
  afterEach(async () => {
    await db.exec('reset role');
    await db.exec('update auth.users set banned_until = null');
  });
  afterAll(async () => {
    await db?.close();
  });

  it('does not change pre-migration archives or revisions', async () => {
    await actAs(owner);
    const result = await read(existing.id);
    expect(result.revision).toBe(existing.revision);
    expect(result.workspace.schemaVersion).toBe(3);
    expect(result.workspace).not.toHaveProperty('visualViews');
    expect(result.workspace.savedViews).toMatchObject([{ name: 'Existing view' }]);
    expect(workspaceSchema.safeParse(result.workspace).success).toBe(true);
  });

  it('round-trips v4 views atomically while keeping them owner-only and out of shares', async () => {
    const workspace = withViews();
    await actAs(owner);
    const cloud = await save(null, null, workspace);
    const saved = await read(cloud.id);
    expect(saved.workspace.schemaVersion).toBe(4);
    expect(saved.workspace.visualViews).toEqual(workspace.visualViews);
    expect(workspaceSchema.parse(saved.workspace)).toMatchObject({ visualViews: workspace.visualViews });
    const share = (
      await db.query<{ result: { id: string } }>(
        'select public.mythos_create_share($1::uuid,$2::bigint,$3::text[],false,1) as result',
        [cloud.id, cloud.revision, [workspace.entries[0].id]],
      )
    ).rows[0].result;
    await expect(db.query('select * from public.mythos_visual_views')).rejects.toThrow(/permission denied/);
    await expect(
      db.query('select public.mythos_save_universe_active_internal(null,null,$1::jsonb)', [
        JSON.stringify(workspace),
      ]),
    ).rejects.toThrow(/permission denied/);
    await actAs(other);
    await expect(read(cloud.id)).rejects.toThrow(/access denied/);
    await expect(save(cloud.id, cloud.revision, workspace)).rejects.toThrow(/access denied/);
    await db.exec('reset role');
    await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1::uuid", [
      owner,
    ]);
    await actAs(owner);
    await expect(read(cloud.id)).rejects.toThrow(/suspended/);
    await expect(save(cloud.id, cloud.revision, workspace)).rejects.toThrow(/suspended/);
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub', '', false)");
    await db.exec('set role anon');
    const publicShare = (
      await db.query<{ result: unknown }>('select public.mythos_read_share($1::uuid) as result', [share.id])
    ).rows[0].result;
    expect(JSON.stringify(publicShare)).not.toContain('Keeper connections');
    await expect(read(cloud.id)).rejects.toThrow(/permission denied/);
  });

  it('blocks stale and older clients from overwriting v4 views until explicitly removed', async () => {
    await actAs(owner);
    const workspace = withViews();
    const cloud = await save(null, null, workspace);
    const old = createSampleWorkspace();
    await expect(save(cloud.id, cloud.revision - 1, old)).rejects.toThrow(/VERSION_CONFLICT/);
    await expect(save(cloud.id, cloud.revision, old)).rejects.toThrow(/ARCHIVE_REQUIRES_NEWER_CLIENT/);
    const legacy = { ...old, schemaVersion: 2 } as Record<string, unknown>;
    delete legacy.savedViews;
    await expect(save(cloud.id, cloud.revision, legacy)).rejects.toThrow(/ARCHIVE_REQUIRES_NEWER_CLIENT/);
    expect((await read(cloud.id)).workspace.visualViews).toEqual(workspace.visualViews);
    const cleared = await save(cloud.id, cloud.revision, { ...workspace, visualViews: [] });
    expect((await read(cloud.id)).workspace).not.toHaveProperty('visualViews');
    const oldSaved = await save(cloud.id, cleared.revision, old);
    expect(oldSaved.revision).toBe(cleared.revision + 1);
    expect((await read(cloud.id)).workspace.schemaVersion).toBe(2);
  });

  it('rejects malformed, over-limit or inconsistent visual views without changing the archive', async () => {
    await actAs(owner);
    const workspace = withViews();
    const cloud = await save(null, null, workspace);
    const badViews: unknown[] = [
      [timeline, timeline],
      [{ ...timeline, name: '😀'.repeat(41) }],
      [{ ...timeline, direction: 'Unknown' }],
      [{ ...timeline, unexpected: true }],
      [{ ...graph, pinnedIds: ['art-01', 'art-01'] }],
      [{ ...graph, expandedIds: ['art-01'] }],
      [{ ...graph, hiddenIds: ['el-01'] }],
      [{ ...graph, zoom: 3 }],
      [{ ...graph, panX: 1_000_000_001 }],
      [{ ...graph, pinnedIds: 'bad' }],
      Array.from({ length: 101 }, (_, id) => ({ ...timeline, id: `view-${id}` })),
      Array.from({ length: 3 }, (_, index) => ({
        ...graph,
        id: `large-${index}`,
        focusId: '',
        pinnedIds: [],
        expandedIds: [],
        hiddenIds: Array.from({ length: 4000 }, (_, id) => `node-${id}`),
      })),
    ];
    for (const [index, views] of badViews.entries()) {
      const bad = { ...workspace, visualViews: views };
      expect(workspaceSchema.safeParse(bad).success, `invalid case ${index}`).toBe(false);
      await expect(save(cloud.id, cloud.revision, bad)).rejects.toThrow(/Invalid timeline or diagram views/);
    }
    await expect(
      save(cloud.id, cloud.revision, { ...workspace, padding: 'x'.repeat(20_000_000) }),
    ).rejects.toThrow(/exceeds 20 MB/);
    const saved = await read(cloud.id);
    expect(saved.revision).toBe(cloud.revision);
    expect(saved.workspace.visualViews).toEqual(workspace.visualViews);
  }, 30_000);
});
