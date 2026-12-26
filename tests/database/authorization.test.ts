import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSampleWorkspace, snapshotEntry, updateEntry, workspaceSchema } from '../../src/lib/archive';
import { detailTemplateGroups, suggestDetails } from '../../src/lib/detail-templates';
import { editRelationship } from '../../src/lib/relationship-edit';
import { applyMarkdownImport } from '../../src/lib/markdown-import';

const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const priorMigration = [
  '20261220151936_mythos_schema',
  '20261220152004_mythos_validation',
  '20261220152025_mythos_sync',
  '20261220152831_mythos_delete',
  '20261220160037_mythos_sharing',
]
  .map((name) => readFileSync(new URL(`../../supabase/migrations/${name}.sql`, import.meta.url), 'utf8'))
  .join('\n');
const savedViewsMigration = readFileSync(
  new URL('../../supabase/migrations/20261221023314_mythos_saved_views.sql', import.meta.url),
  'utf8',
);
let db: PGlite;
let cloudId: string;
let revision: number;
let existingId: string;
let legacyArchive: Record<string, unknown>;
const archive = createSampleWorkspace();
archive.savedViews = [
  {
    id: 'private-view',
    name: 'My private view',
    page: 'all',
    query: 'PRIVATE_SEARCH_MARKER',
    filterType: 'Character',
    status: 'Canon',
    tag: 'Starbound',
    favoritesOnly: true,
    sort: 'Name A–Z',
    layout: 'list',
  },
];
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
    await db.exec(priorMigration);
    // Seed a real schema-2 universe before applying the new migration.
    legacyArchive = JSON.parse(JSON.stringify(archive));
    legacyArchive.schemaVersion = 2;
    delete legacyArchive.savedViews;
    await actAs(owner);
    existingId = (await save(null, null, legacyArchive)).id;
    await db.exec('reset role');
    await db.exec(savedViewsMigration);
  }, 30000);
  afterAll(async () => {
    await db?.close();
  });

  it('upgrades an existing cloud universe without changing its revision or older clients losing views', async () => {
    await actAs(owner);
    const original = await db.query<{ result: { workspace: unknown; revision: number } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [existingId],
    );
    expect(original.rows[0].result.revision).toBe(1);
    expect(original.rows[0].result.workspace).toEqual(legacyArchive);
    const upgraded = workspaceSchema.parse(original.rows[0].result.workspace);
    expect(upgraded.savedViews).toEqual([]);
    upgraded.savedViews = archive.savedViews;
    const newClient = await save(existingId, 1, upgraded);
    expect(newClient.revision).toBe(2);
    await expect(save(existingId, 1, legacyArchive)).rejects.toThrow(/VERSION_CONFLICT/);
    // An old client holding the current revision can save known fields, but its
    // schema-2 payload must not replace the views it cannot see.
    const oldClient = await save(existingId, 2, legacyArchive);
    const read = await db.query<{ result: { workspace: typeof archive; revision: number } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [existingId],
    );
    expect(read.rows[0].result.revision).toBe(oldClient.revision);
    expect(read.rows[0].result.workspace.schemaVersion).toBe(3);
    expect(read.rows[0].result.workspace.savedViews).toEqual(archive.savedViews);
    await db.query('select public.mythos_delete_universe($1::uuid, $2::bigint)', [
      existingId,
      oldClient.revision,
    ]);
  });

  it('round-trips a batch import through current and legacy cloud saves without dropping existing data', async () => {
    await actAs(owner);
    const created = await save(null, null, archive);
    const items = [
      {
        index: 0,
        fileName: 'scribe.md',
        title: 'The Moonlit Scribe',
        body: '    Indented lore ✨\nA second line.',
        selected: true,
        type: 'Character' as const,
        customType: '',
      },
      {
        index: 1,
        fileName: 'ledger.md',
        title: 'The Ledger',
        body: 'A custom record.',
        selected: true,
        type: 'Custom' as const,
        customType: 'Chronicle',
      },
    ];
    let next = 0;
    const imported = applyMarkdownImport(
      archive,
      items,
      'skip',
      '2025-03-01T00:00:00.000Z',
      () => `import-${++next}`,
    );
    if (!imported.ok) throw new Error(imported.message);
    const updated = await save(created.id, created.revision, imported.workspace);
    await expect(save(created.id, created.revision, archive)).rejects.toThrow(/VERSION_CONFLICT/);
    const read = await db.query<{ result: { workspace: typeof archive } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [created.id],
    );
    expect(read.rows[0].result.workspace).toEqual(imported.workspace);
    expect(read.rows[0].result.workspace.entries.slice(2)).toEqual(archive.entries);
    const legacy = JSON.parse(JSON.stringify(imported.workspace));
    legacy.schemaVersion = 2;
    delete legacy.savedViews;
    legacy.universe.description = 'A legacy edit';
    const legacySave = await save(created.id, updated.revision, legacy);
    const afterLegacy = await db.query<{ result: { workspace: typeof archive } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [created.id],
    );
    expect(afterLegacy.rows[0].result.workspace.entries.slice(0, 2)).toEqual(
      imported.workspace.entries.slice(0, 2),
    );
    expect(afterLegacy.rows[0].result.workspace.savedViews).toEqual(archive.savedViews);
    expect(afterLegacy.rows[0].result.workspace.relationships).toEqual(archive.relationships);
    await db.query('select public.mythos_delete_universe($1::uuid, $2::bigint)', [
      created.id,
      legacySave.revision,
    ]);
  });

  it('retains collection and member ordering, including archived entries, through current and legacy saves', async () => {
    await actAs(owner);
    const document = structuredClone(archive);
    const archived = document.entries.find((entry) => entry.id === 'art-01');
    if (!archived) throw new Error('Expected sample artifact');
    archived.archivedAt = '2025-01-01T00:00:00.000Z';
    const created = await save(null, null, document);
    const reordered = structuredClone(document);
    reordered.collections[0].entryIds = ['event-01', 'art-01', 'el-01'];
    reordered.collections.reverse();
    const updated = await save(created.id, created.revision, reordered);
    await expect(save(created.id, created.revision, document)).rejects.toThrow(/VERSION_CONFLICT/);
    const read = await db.query<{ result: { workspace: typeof archive } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [created.id],
    );
    expect(read.rows[0].result.workspace).toEqual(reordered);
    const legacy = JSON.parse(JSON.stringify(reordered));
    legacy.schemaVersion = 2;
    delete legacy.savedViews;
    legacy.universe.description = 'Edited by a legacy client';
    const legacySave = await save(created.id, updated.revision, legacy);
    const afterLegacy = await db.query<{ result: { workspace: typeof archive } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [created.id],
    );
    expect(afterLegacy.rows[0].result.workspace.collections).toEqual(reordered.collections);
    expect(afterLegacy.rows[0].result.workspace.entries).toEqual(reordered.entries);
    expect(afterLegacy.rows[0].result.workspace.relationships).toEqual(reordered.relationships);
    expect(afterLegacy.rows[0].result.workspace.savedViews).toEqual(reordered.savedViews);
    await db.query('select public.mythos_delete_universe($1::uuid, $2::bigint)', [
      created.id,
      legacySave.revision,
    ]);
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

  it('round-trips optional detail prompts through current and legacy cloud saves', async () => {
    await actAs(owner);
    const document = structuredClone(archive);
    const additions = suggestDetails(document.entries[0].fields, detailTemplateGroups.Character[0].labels);
    if (additions.status !== 'added') throw new Error('Expected identity details to fit');
    document.entries[0].fields = additions.fields;
    document.entries[0].fields[0].value = 'A private title';
    const created = await save(null, null, document);
    const read = await db.query<{ result: { workspace: typeof archive } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [created.id],
    );
    expect(read.rows[0].result.workspace.entries[0].fields).toEqual(document.entries[0].fields);
    const legacy = JSON.parse(JSON.stringify(document));
    legacy.schemaVersion = 2;
    delete legacy.savedViews;
    legacy.entries[0].summary = 'Edited by an older client';
    const updated = await save(created.id, created.revision, legacy);
    const afterLegacySave = await db.query<{ result: { workspace: typeof archive } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [created.id],
    );
    expect(afterLegacySave.rows[0].result.workspace.entries[0].fields).toEqual(document.entries[0].fields);
    expect(afterLegacySave.rows[0].result.workspace.savedViews).toEqual(document.savedViews);
    await db.query('select public.mythos_delete_universe($1::uuid, $2::bigint)', [
      created.id,
      updated.revision,
    ]);
  });

  it('round-trips a retargeted connection through current and legacy cloud saves', async () => {
    await actAs(owner);
    const document = structuredClone(archive);
    const edited = editRelationship(document, 'rel-01', {
      sourceId: 'world-01',
      targetId: 'el-01',
      type: 'watched over',
    });
    expect(edited.error).toBeNull();
    expect(edited.changed).toBe(true);
    const created = await save(null, null, edited.workspace);
    const read = await db.query<{ result: { workspace: typeof archive } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [created.id],
    );
    expect(read.rows[0].result.workspace.relationships).toEqual(edited.workspace.relationships);
    expect(read.rows[0].result.workspace.entries).toEqual(document.entries);
    const legacy = JSON.parse(JSON.stringify(edited.workspace));
    legacy.schemaVersion = 2;
    delete legacy.savedViews;
    legacy.entries[0].summary = 'Edited by an older client';
    const updated = await save(created.id, created.revision, legacy);
    const after = await db.query<{ result: { workspace: typeof archive } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [created.id],
    );
    expect(after.rows[0].result.workspace.relationships).toEqual(edited.workspace.relationships);
    expect(after.rows[0].result.workspace.savedViews).toEqual(document.savedViews);
    await expect(save(created.id, created.revision, edited.workspace)).rejects.toThrow(/VERSION_CONFLICT/);
    await db.query('select public.mythos_delete_universe($1::uuid, $2::bigint)', [
      created.id,
      updated.revision,
    ]);
  });

  it('enforces owner isolation and prevents direct writes', async () => {
    await actAs(other);
    const list = await db.query('select id from public.mythos_universes');
    expect(list.rows).toHaveLength(0);
    const entries = await db.query('select id from public.mythos_entries');
    expect(entries.rows).toHaveLength(0);
    const views = await db.query('select id from public.mythos_saved_views');
    expect(views.rows).toHaveLength(0);
    await expect(db.query('select public.mythos_read_universe($1::uuid)', [cloudId])).rejects.toThrow(
      /access denied/,
    );
    await expect(save(cloudId, revision, archive)).rejects.toThrow(/access denied/);
    await expect(
      db.query("update public.mythos_universes set name = 'stolen' where id = $1::uuid", [cloudId]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.query('delete from public.mythos_saved_views where universe_id = $1::uuid', [cloudId]),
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

  it('preserves views on legacy writes and removes them only when explicitly supplied', async () => {
    await actAs(owner);
    const legacy = JSON.parse(JSON.stringify(archive));
    legacy.schemaVersion = 2;
    legacy.universe.name = 'New name';
    delete legacy.savedViews;
    // A client that read before the view was created cannot overwrite the newer revision.
    await expect(save(cloudId, revision - 1, legacy)).rejects.toThrow(/VERSION_CONFLICT/);
    // Even an unexpected schema-2 payload with an empty array must not erase views.
    await expect(save(cloudId, revision, { ...legacy, savedViews: [] })).rejects.toThrow(
      /Invalid saved views/,
    );
    const updated = await save(cloudId, revision, legacy);
    revision = updated.revision;
    let read = await db.query<{ result: { workspace: typeof archive; revision: number } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [cloudId],
    );
    expect(read.rows[0].result.workspace.schemaVersion).toBe(3);
    expect(read.rows[0].result.workspace.savedViews).toEqual(archive.savedViews);

    const empty = { ...archive, universe: { ...archive.universe, name: 'New name' }, savedViews: [] };
    const cleared = await save(cloudId, revision, empty);
    revision = cleared.revision;
    read = await db.query<{ result: { workspace: typeof archive; revision: number } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [cloudId],
    );
    // A schema-2 reader can still open universes with no saved views, while
    // the current client normalizes the response to a complete version 3.
    expect(read.rows[0].result.workspace.schemaVersion).toBe(2);
    expect(read.rows[0].result.workspace).not.toHaveProperty('savedViews');
    expect(workspaceSchema.parse(read.rows[0].result.workspace).savedViews).toEqual([]);
    const restored = await save(cloudId, revision, {
      ...archive,
      universe: { ...archive.universe, name: 'New name' },
    });
    revision = restored.revision;
  });

  it('rejects invalid saved views without altering the archive or its revision', async () => {
    await actAs(owner);
    const missing = JSON.parse(JSON.stringify(archive));
    delete missing.savedViews;
    await expect(save(cloudId, revision, missing)).rejects.toThrow(/Invalid saved views/);
    const duplicate = structuredClone(archive);
    duplicate.savedViews.push({ ...duplicate.savedViews[0] });
    await expect(save(cloudId, revision, duplicate)).rejects.toThrow(/Invalid saved views/);
    const invalid = structuredClone(archive);
    invalid.savedViews[0].layout = 'unsafe' as 'grid';
    await expect(save(cloudId, revision, invalid)).rejects.toThrow(/Invalid saved views/);
    const read = await db.query<{ result: { workspace: typeof archive; revision: number } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [cloudId],
    );
    expect(read.rows[0].result.revision).toBe(revision);
    expect(read.rows[0].result.workspace.savedViews).toEqual(archive.savedViews);
  });

  it('matches browser limits for Unicode saved-view fields and rejects unknown fields', async () => {
    await actAs(owner);
    const invalidViews = [
      { ...archive.savedViews[0], id: '😀'.repeat(101) },
      { ...archive.savedViews[0], name: '😀'.repeat(41) },
      { ...archive.savedViews[0], name: '\u00a0' },
      { ...archive.savedViews[0], name: ' padded ' },
      { ...archive.savedViews[0], query: '😀'.repeat(251) },
      { ...archive.savedViews[0], tag: '😀'.repeat(21) },
      { ...archive.savedViews[0], page: 'worlds' }, // type filter is only available on All entries
      { ...archive.savedViews[0], unexpected: 'do not silently drop this' },
    ];
    for (const view of invalidViews) {
      await expect(save(cloudId, revision, { ...archive, savedViews: [view] })).rejects.toThrow(
        /Invalid saved views/,
      );
    }
    const valid = structuredClone(archive);
    valid.savedViews = [
      {
        ...archive.savedViews[0],
        id: '😀'.repeat(100),
        name: '😀'.repeat(40),
        query: '😀'.repeat(250),
        tag: '😀'.repeat(20),
      },
    ];
    expect(workspaceSchema.safeParse(valid).success).toBe(true);
    const created = await save(null, null, valid);
    const read = await db.query<{ result: { workspace: unknown } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [created.id],
    );
    expect(workspaceSchema.parse(read.rows[0].result.workspace).savedViews).toEqual(valid.savedViews);
    await db.query('select public.mythos_delete_universe($1::uuid, $2::bigint)', [
      created.id,
      created.revision,
    ]);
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
    expect(JSON.stringify(snapshot)).not.toContain('PRIVATE_SEARCH_MARKER');
    await expect(db.query('select * from public.mythos_shares')).rejects.toThrow(/permission denied/);
    await expect(db.query('select * from public.mythos_saved_views')).rejects.toThrow(/permission denied/);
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
    const remainingViews = await db.query(
      'select id from public.mythos_saved_views where universe_id = $1::uuid',
      [cloudId],
    );
    expect(remainingViews.rows).toHaveLength(0);
    // Recreate the universe for the subsequent guarded-deletion checks.
    await actAs(owner);
    const restored = await save(null, null, archive);
    cloudId = restored.id;
    revision = restored.revision;
  });
  it('accepts a cover at the optimized binary limit through archive validation and cloud save', async () => {
    await actAs(owner);
    const workspace = structuredClone(archive);
    // Validation checks the supported data-URL envelope and encoded length;
    // browser tests separately exercise real image encoding and decoding.
    const image = `data:image/webp;base64,${Buffer.alloc(1_000_000).toString('base64')}`;
    workspace.entries[0].image = image;
    expect(image.length).toBeLessThan(1_600_000);
    expect(workspaceSchema.safeParse(workspace).success).toBe(true);
    const created = await save(null, null, workspace);
    const read = await db.query<{ result: { workspace: typeof archive } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [created.id],
    );
    expect(read.rows[0].result.workspace.entries[0].image).toBe(image);
    await db.query('select public.mythos_delete_universe($1::uuid, $2::bigint)', [
      created.id,
      created.revision,
    ]);
  }, 20_000);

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
