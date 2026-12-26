import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSampleWorkspace, type Workspace } from '../../src/lib/archive';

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
async function anonymous() {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  await db.exec('set role anon');
}
async function save(workspace: Workspace) {
  return (
    await db.query<{ result: { id: string; revision: number } }>(
      'select public.mythos_save_universe(null, null, $1::jsonb) as result',
      [JSON.stringify(workspace)],
    )
  ).rows[0].result;
}
async function publish(
  id: string,
  revision: number,
  entryIds: string[],
  title = 'Public chronicles',
  description = 'A public description',
  images = false,
  publicationVersion: string | null = null,
) {
  return (
    await db.query<{
      result: {
        id: string;
        version: string;
        title: string;
        description: string;
        entry_count: number;
        updated_at: string;
      };
    }>('select public.mythos_publish_universe($1::uuid,$2::bigint,$3::uuid,$4,$5,$6::text[],$7) as result', [
      id,
      revision,
      publicationVersion,
      title,
      description,
      entryIds,
      images,
    ])
  ).rows[0].result;
}
async function search(query = '', offset = 0) {
  return (
    await db.query<{ result: { items: Array<Record<string, unknown>>; has_more: boolean } }>(
      'select public.mythos_search_publications($1,$2) as result',
      [query, offset],
    )
  ).rows[0].result;
}
async function read(id: string) {
  return (
    await db.query<{ result: { name: string; entries: Array<Record<string, unknown>> } | null }>(
      'select public.mythos_read_publication($1::uuid) as result',
      [id],
    )
  ).rows[0].result;
}

describe('explicit public catalog snapshots', () => {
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
        ('${owner}', 'owner@example.invalid', now()), ('${other}', 'other@example.invalid', now());
    `);
    await db.exec(migrations);
  }, 30_000);
  beforeEach(async () => {
    await db.exec(`
      reset role;
      truncate public.mythos_universes cascade;
      update auth.users set banned_until = null;
    `);
  });
  afterAll(async () => {
    await db?.close();
  });

  it('publishes only explicitly selected fields; the public search cannot see private archives or bearer links', async () => {
    const workspace = createSampleWorkspace();
    workspace.universe.name = 'PRIVATE_UNIVERSE_MARKER';
    workspace.universe.description = 'PRIVATE_DESCRIPTION_MARKER';
    workspace.entries[0].body = 'Chosen public notes';
    workspace.entries[0].revisions = [
      {
        id: 'old',
        savedAt: '2026-01-01T00:00:00.000Z',
        snapshot: { ...workspace.entries[0], body: 'PRIVATE_REVISION_MARKER' },
      },
    ];
    workspace.entries[1].title = 'PRIVATE_ENTRY_MARKER';
    workspace.entries[1].body = 'PRIVATE_LORE_MARKER';
    workspace.savedViews = [
      {
        id: 'private-view',
        name: 'PRIVATE_VIEW_MARKER',
        page: 'all',
        query: '',
        filterType: 'All types',
        status: 'All statuses',
        tag: '',
        favoritesOnly: false,
        sort: 'Recently edited',
        layout: 'grid',
      },
    ];
    await actAs(owner);
    const cloud = await save(workspace);
    const share = (
      await db.query<{ result: { id: string } }>(
        'select public.mythos_create_share($1::uuid, $2::bigint, $3::text[], false, 1) as result',
        [cloud.id, cloud.revision, [workspace.entries[1].id]],
      )
    ).rows[0].result;
    await anonymous();
    expect((await search()).items).toEqual([]);
    await actAs(owner);
    const publication = await publish(cloud.id, cloud.revision, [workspace.entries[0].id]);
    expect(publication).toMatchObject({ title: 'Public chronicles', entry_count: 1 });
    expect(publication.id).not.toBe(share.id);

    await anonymous();
    const listing = await search('CHRONICLES');
    expect(listing).toMatchObject({
      has_more: false,
      items: [{ id: publication.id, title: 'Public chronicles' }],
    });
    expect(await search('PRIVATE_ENTRY_MARKER')).toMatchObject({ items: [] });
    expect(await search('%')).toMatchObject({ items: [] });
    const snapshot = await read(publication.id);
    expect(snapshot).toMatchObject({
      name: 'Public chronicles',
      entries: [{ body: 'Chosen public notes', image: '' }],
    });
    const exposed = JSON.stringify({ listing, snapshot });
    for (const privateValue of [
      'PRIVATE_UNIVERSE_MARKER',
      'PRIVATE_DESCRIPTION_MARKER',
      'PRIVATE_ENTRY_MARKER',
      'PRIVATE_LORE_MARKER',
      'PRIVATE_REVISION_MARKER',
      'PRIVATE_VIEW_MARKER',
      share.id,
      owner,
    ])
      expect(exposed).not.toContain(privateValue);
    expect(snapshot?.entries[0]).not.toHaveProperty('revisions');
    expect(snapshot?.entries[0]).not.toHaveProperty('favorite');
    await expect(db.query('select * from public.mythos_publications')).rejects.toThrow(/permission denied/);
    await expect(db.query('select public.mythos_my_publication($1::uuid)', [cloud.id])).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      db.query('select public.mythos_unpublish_universe($1::uuid,$2::uuid)', [
        publication.id,
        publication.version,
      ]),
    ).rejects.toThrow(/permission denied/);
  });

  it('requires ownership, an active account, a current revision and valid selected entries', async () => {
    const workspace = createSampleWorkspace();
    workspace.entries[1].archivedAt = '2026-01-01T00:00:00.000Z';
    await actAs(owner);
    const cloud = await save(workspace);
    await expect(publish(cloud.id, cloud.revision + 1, [workspace.entries[0].id])).rejects.toThrow(
      /VERSION_CONFLICT/,
    );
    await expect(publish(cloud.id, cloud.revision, [])).rejects.toThrow(/between 1 and 100/);
    await expect(
      publish(cloud.id, cloud.revision, [workspace.entries[0].id, workspace.entries[0].id]),
    ).rejects.toThrow(/distinct/);
    await expect(publish(cloud.id, cloud.revision, [workspace.entries[1].id])).rejects.toThrow(
      /missing, archived/,
    );
    await expect(publish(cloud.id, cloud.revision, ['not-an-entry'])).rejects.toThrow(/missing, archived/);
    await expect(publish(cloud.id, cloud.revision, [workspace.entries[0].id], '  ')).rejects.toThrow(
      /Invalid public title/,
    );
    await expect(
      publish(cloud.id, cloud.revision, [workspace.entries[0].id], 'Valid', 'x'.repeat(501)),
    ).rejects.toThrow(/Invalid public title/);
    await expect(
      publish(cloud.id, cloud.revision, [workspace.entries[0].id], '😀'.repeat(61)),
    ).rejects.toThrow(/Invalid public title/);
    const publication = await publish(cloud.id, cloud.revision, [workspace.entries[0].id]);
    await actAs(other);
    await expect(publish(cloud.id, cloud.revision, [workspace.entries[0].id])).rejects.toThrow(
      /access denied/,
    );
    await expect(db.query('select public.mythos_my_publication($1::uuid)', [cloud.id])).rejects.toThrow(
      /access denied/,
    );
    await expect(
      db.query('select public.mythos_unpublish_universe($1::uuid,$2::uuid)', [
        publication.id,
        publication.version,
      ]),
    ).rejects.toThrow(/access denied/);
    await expect(db.query('select * from public.mythos_publications')).rejects.toThrow(/permission denied/);

    await db.exec('reset role');
    await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1::uuid", [
      owner,
    ]);
    await actAs(owner);
    await expect(publish(cloud.id, cloud.revision, [workspace.entries[0].id])).rejects.toThrow(/suspended/);
    await expect(
      db.query('select public.mythos_unpublish_universe($1::uuid,$2::uuid)', [
        publication.id,
        publication.version,
      ]),
    ).rejects.toThrow(/suspended/);
    await anonymous();
    expect(await read(publication.id)).not.toBeNull();
  });

  it('keeps a stable public URL, changes the snapshot only on republish and removes it on unpublish', async () => {
    const workspace = createSampleWorkspace();
    await actAs(owner);
    const cloud = await save(workspace);
    const first = await publish(cloud.id, cloud.revision, [workspace.entries[0].id], 'First title');
    const changed = structuredClone(workspace);
    changed.entries[0].body = 'Later cloud notes';
    const newRevision = (
      await db.query<{ result: { revision: number } }>(
        'select public.mythos_save_universe($1::uuid,$2::bigint,$3::jsonb) as result',
        [cloud.id, cloud.revision, JSON.stringify(changed)],
      )
    ).rows[0].result.revision;
    await anonymous();
    expect((await read(first.id))?.entries[0].body).not.toBe('Later cloud notes');
    await actAs(owner);
    await expect(publish(cloud.id, cloud.revision, [workspace.entries[0].id])).rejects.toThrow(
      /VERSION_CONFLICT/,
    );
    const second = await publish(
      cloud.id,
      newRevision,
      [workspace.entries[0].id],
      'Updated title',
      'A public description',
      false,
      first.version,
    );
    expect(second.id).toBe(first.id);
    expect(
      (
        await db.query<{ result: unknown }>('select public.mythos_my_publication($1::uuid) as result', [
          cloud.id,
        ])
      ).rows[0].result,
    ).toMatchObject({ version: second.version, publication: { id: first.id, title: 'Updated title' } });
    await anonymous();
    expect(await read(first.id)).toMatchObject({
      name: 'Updated title',
      entries: [{ body: 'Later cloud notes' }],
    });
    await actAs(owner);
    await db.query('select public.mythos_unpublish_universe($1::uuid,$2::uuid)', [first.id, second.version]);
    await anonymous();
    expect(await read(first.id)).toBeNull();
    expect((await search()).items).toEqual([]);
  });

  it('rejects stale publishing and unpublishing, including after a page was removed', async () => {
    const workspace = createSampleWorkspace();
    await actAs(owner);
    const cloud = await save(workspace);
    const state = async () =>
      (
        await db.query<{ result: { version: string | null; publication: unknown } }>(
          'select public.mythos_my_publication($1::uuid) as result',
          [cloud.id],
        )
      ).rows[0].result;
    expect(await state()).toEqual({ version: null, publication: null });
    const first = await publish(cloud.id, cloud.revision, [workspace.entries[0].id], 'First');
    await expect(
      publish(cloud.id, cloud.revision, [workspace.entries[1].id], 'Stale first tab'),
    ).rejects.toThrow(/PUBLICATION_CONFLICT/);
    const second = await publish(
      cloud.id,
      cloud.revision,
      [workspace.entries[1].id],
      'Second',
      '',
      false,
      first.version,
    );
    expect(second.version).not.toBe(first.version);
    await expect(
      publish(cloud.id, cloud.revision, [workspace.entries[0].id], 'Stale update', '', false, first.version),
    ).rejects.toThrow(/PUBLICATION_CONFLICT/);
    await expect(
      db.query('select public.mythos_unpublish_universe($1::uuid,$2::uuid)', [first.id, first.version]),
    ).rejects.toThrow(/PUBLICATION_CONFLICT/);
    expect(await read(first.id)).toMatchObject({
      name: 'Second',
      entries: [{ id: workspace.entries[1].id }],
    });
    const removed = (
      await db.query<{ result: string }>(
        'select public.mythos_unpublish_universe($1::uuid,$2::uuid) as result',
        [second.id, second.version],
      )
    ).rows[0].result;
    expect(removed).not.toBe(second.version);
    expect(await state()).toEqual({ version: removed, publication: null });
    // An old screen that saw no publication must not recreate one after another
    // tab published and then unpublished it (an absent-state ABA transition).
    await expect(
      publish(cloud.id, cloud.revision, [workspace.entries[0].id], 'Stale absent tab'),
    ).rejects.toThrow(/PUBLICATION_CONFLICT/);
    await expect(
      publish(
        cloud.id,
        cloud.revision,
        [workspace.entries[0].id],
        'Stale published tab',
        '',
        false,
        second.version,
      ),
    ).rejects.toThrow(/PUBLICATION_CONFLICT/);
    const recreated = await publish(
      cloud.id,
      cloud.revision,
      [workspace.entries[0].id],
      'Recreated',
      '',
      false,
      removed,
    );
    expect(recreated.id).not.toBe(first.id);
    expect(recreated.version).not.toBe(removed);
    await expect(
      publish(cloud.id, cloud.revision, [workspace.entries[1].id], 'Old update', '', false, first.version),
    ).rejects.toThrow(/PUBLICATION_CONFLICT/);
    await expect(db.query('select * from public.mythos_publication_states')).rejects.toThrow(
      /permission denied/,
    );
    await anonymous();
    expect(await read(recreated.id)).toMatchObject({ name: 'Recreated' });
  });

  it('includes covers only when explicitly requested and removes public access on universe deletion', async () => {
    const workspace = createSampleWorkspace();
    workspace.entries[0].image = 'data:image/png;base64,aGVsbG8=';
    await actAs(owner);
    const cloud = await save(workspace);
    const published = await publish(
      cloud.id,
      cloud.revision,
      [workspace.entries[0].id],
      'Public images',
      '',
      true,
    );
    await anonymous();
    expect((await read(published.id))?.entries[0].image).toBe('data:image/png;base64,aGVsbG8=');
    await actAs(owner);
    const updated = await publish(
      cloud.id,
      cloud.revision,
      [workspace.entries[0].id],
      'No images',
      '',
      false,
      published.version,
    );
    expect(updated.id).toBe(published.id);
    await anonymous();
    expect((await read(published.id))?.entries[0].image).toBe('');
    await actAs(owner);
    await db.query('select public.mythos_delete_universe($1::uuid,$2::bigint)', [cloud.id, cloud.revision]);
    await anonymous();
    expect(await read(published.id)).toBeNull();
    expect((await search()).items).toEqual([]);
  });

  it('bounds and pages directory results without returning account or snapshot content', async () => {
    await db.exec(`
      reset role;
      insert into public.mythos_universes(id, owner_id, name)
        select gen_random_uuid(), '${owner}', 'private ' || n from generate_series(1, 23) n;
      insert into public.mythos_publications(universe_id, owner_id, title, description, entry_count, snapshot)
        select id, '${owner}', 'Public ' || name, 'Visible only', 1,
          '{"name":"Public", "entries":[], "secret":"PRIVATE_SNAPSHOT_MARKER"}'::jsonb
        from public.mythos_universes;
    `);
    await anonymous();
    const first = await search('public');
    const second = await search('public', 20);
    expect(first.items).toHaveLength(20);
    expect(first.has_more).toBe(true);
    expect(second.items).toHaveLength(3);
    expect(second.has_more).toBe(false);
    expect(new Set([...first.items, ...second.items].map((item) => item.id)).size).toBe(23);
    expect(JSON.stringify(first)).not.toContain('PRIVATE_SNAPSHOT_MARKER');
    expect(JSON.stringify(first)).not.toContain(owner);
    await expect(search('x'.repeat(121))).rejects.toThrow(/Invalid public search/);
    await expect(search('', -1)).rejects.toThrow(/Invalid public search/);
    await expect(search('', 10001)).rejects.toThrow(/Invalid public search/);
  });
});
