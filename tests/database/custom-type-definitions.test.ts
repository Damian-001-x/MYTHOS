import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createSampleWorkspace, workspaceSchema } from '../../src/lib/archive';

const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const directory = new URL('../../supabase/migrations/', import.meta.url);
const migration = '20261222184807_mythos_custom_type_definitions.sql';
const prior = readdirSync(directory)
  .filter((name) => name.endsWith('.sql') && name < migration)
  .sort()
  .map((name) => readFileSync(new URL(name, directory), 'utf8'))
  .join('\n');
let db: PGlite;
let previous: { id: string; revision: number };

const timeline = {
  id: 'timeline-view',
  name: 'PRIVATE_VIEW_MARKER',
  kind: 'timeline' as const,
  direction: 'Chronological' as const,
  era: '',
  calendar: '',
  tag: '',
  relatedId: '',
};
const template = {
  id: 'vehicle-template',
  name: 'PRIVATE_TEMPLATE_MARKER',
  icon: 'compass' as const,
  fields: ['PRIVATE_FIELD_MARKER', 'Range', 'Crew'],
};
function withTemplates() {
  const archive = createSampleWorkspace();
  archive.savedViews = [
    {
      id: 'archive-view',
      name: 'Archive view',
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
  return {
    ...archive,
    schemaVersion: 5 as const,
    visualViews: [timeline],
    customTypeDefinitions: [template],
  };
}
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

describe('independent reusable custom type templates', () => {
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
    const archive = withTemplates();
    previous = await save(null, null, { ...archive, schemaVersion: 4, customTypeDefinitions: undefined });
    await db.exec('reset role');
    await db.exec(readFileSync(new URL(migration, directory), 'utf8'));
  }, 30_000);
  afterEach(async () => {
    await db.exec('reset role');
    await db.exec('update auth.users set banned_until = null');
  });
  afterAll(async () => {
    await db?.close();
  });

  it('leaves earlier v4 archives and their revisions unchanged', async () => {
    await actAs(owner);
    const result = await read(previous.id);
    expect(result.revision).toBe(previous.revision);
    expect(result.workspace).toMatchObject({ schemaVersion: 4, visualViews: [timeline] });
    expect(result.workspace).not.toHaveProperty('customTypeDefinitions');
    expect(workspaceSchema.safeParse(result.workspace).success).toBe(true);
  });

  it('keeps v5 templates private while sharing or publishing selected entries', async () => {
    const workspace = withTemplates();
    await actAs(owner);
    const cloud = await save(null, null, workspace);
    const stored = await read(cloud.id);
    expect(stored.workspace).toMatchObject({
      schemaVersion: 5,
      visualViews: [timeline],
      customTypeDefinitions: [template],
      savedViews: workspace.savedViews,
    });
    expect(workspaceSchema.parse(stored.workspace)).toMatchObject(workspace);
    const share = (
      await db.query<{ result: { id: string } }>(
        'select public.mythos_create_share($1::uuid,$2::bigint,$3::text[],false,1) as result',
        [cloud.id, cloud.revision, [workspace.entries[0].id]],
      )
    ).rows[0].result;
    const publication = (
      await db.query<{ result: { id: string } }>(
        'select public.mythos_publish_universe($1::uuid,$2::bigint,null,$3,$4,$5::text[],false) as result',
        [cloud.id, cloud.revision, 'A public world', '', [workspace.entries[0].id]],
      )
    ).rows[0].result;
    await expect(db.query('select * from public.mythos_custom_type_definitions')).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      db.query('select public.mythos_read_universe_v4_internal($1::uuid)', [cloud.id]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.query('select public.mythos_save_universe_v4_internal(null,null,$1::jsonb)', [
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
    await anonymous();
    const publicShare = (
      await db.query<{ result: unknown }>('select public.mythos_read_share($1::uuid) as result', [share.id])
    ).rows[0].result;
    const publicPage = (
      await db.query<{ result: unknown }>('select public.mythos_read_publication($1::uuid) as result', [
        publication.id,
      ])
    ).rows[0].result;
    for (const secret of [template.name, template.fields[0], timeline.name]) {
      expect(JSON.stringify(publicShare)).not.toContain(secret);
      expect(JSON.stringify(publicPage)).not.toContain(secret);
    }
    await expect(read(cloud.id)).rejects.toThrow(/permission denied/);
  });

  it('blocks older or stale writes until the last template is explicitly cleared', async () => {
    await actAs(owner);
    const workspace = withTemplates();
    const cloud = await save(null, null, workspace);
    const { customTypeDefinitions: _definitions, visualViews: _views, ...base } = workspace;
    const v4 = { ...base, schemaVersion: 4, visualViews: workspace.visualViews };
    const v3 = { ...base, schemaVersion: 3 };
    const { savedViews: _saved, ...v2base } = v3;
    const v2 = { ...v2base, schemaVersion: 2 };
    await expect(save(cloud.id, cloud.revision - 1, v4)).rejects.toThrow(/VERSION_CONFLICT/);
    for (const old of [v2, v3, v4])
      await expect(save(cloud.id, cloud.revision, old)).rejects.toThrow(/ARCHIVE_REQUIRES_NEWER_CLIENT/);
    expect((await read(cloud.id)).workspace.customTypeDefinitions).toEqual([template]);

    // Clearing templates retains visual views and permits only v4-capable clients.
    const cleared = await save(cloud.id, cloud.revision, { ...workspace, customTypeDefinitions: [] });
    expect((await read(cloud.id)).workspace).toMatchObject({ schemaVersion: 4, visualViews: [timeline] });
    await expect(save(cloud.id, cleared.revision, v3)).rejects.toThrow(/ARCHIVE_REQUIRES_NEWER_CLIENT/);
    const v4saved = await save(cloud.id, cleared.revision, v4);
    const clearedViews = await save(cloud.id, v4saved.revision, { ...v4, visualViews: [] });
    expect((await read(cloud.id)).workspace).toMatchObject({
      schemaVersion: 3,
      savedViews: workspace.savedViews,
    });
    const v3saved = await save(cloud.id, clearedViews.revision, v3);
    expect(v3saved.revision).toBe(clearedViews.revision + 1);
  });

  it('retains explicit v5 definitions if all visual views are removed', async () => {
    await actAs(owner);
    const workspace = withTemplates();
    const cloud = await save(null, null, workspace);
    await save(cloud.id, cloud.revision, { ...workspace, visualViews: [] });
    const result = await read(cloud.id);
    expect(result.workspace).toMatchObject({
      schemaVersion: 5,
      visualViews: [],
      customTypeDefinitions: [template],
    });
    expect(workspaceSchema.safeParse(result.workspace).success).toBe(true);
  });

  it('rejects malformed definitions and oversized writes without changing the archive', async () => {
    await actAs(owner);
    const workspace = withTemplates();
    const cloud = await save(null, null, workspace);
    const invalid: unknown[] = [
      [template, template],
      [{ ...template, name: '' }],
      [{ ...template, name: '😀'.repeat(31) }],
      [{ ...template, name: 'line\nbreak' }],
      [{ ...template, id: '😀'.repeat(101) }],
      [{ ...template, icon: 'unknown' }],
      [{ ...template, fields: ['Crew', 'Crew'] }],
      [{ ...template, fields: ['Crew\nRange'] }],
      [{ ...template, fields: ['😀'.repeat(31)] }],
      [{ ...template, fields: Array.from({ length: 31 }, (_, id) => `field-${id}`) }],
      [{ ...template, fields: 'not-an-array' }],
      [{ ...template, extra: true }],
      Array.from({ length: 101 }, (_, id) => ({ ...template, id: `template-${id}` })),
    ];
    for (const [index, definitions] of invalid.entries()) {
      const bad = { ...workspace, customTypeDefinitions: definitions };
      expect(workspaceSchema.safeParse(bad).success, `invalid case ${index}`).toBe(false);
      await expect(save(cloud.id, cloud.revision, bad)).rejects.toThrow(/Invalid custom type definitions/);
    }
    await expect(
      save(cloud.id, cloud.revision, { ...workspace, padding: 'x'.repeat(20_000_000) }),
    ).rejects.toThrow(/exceeds 20 MB/);
    const stored = await read(cloud.id);
    expect(stored.revision).toBe(cloud.revision);
    expect(stored.workspace.customTypeDefinitions).toEqual([template]);
  }, 30_000);
});
