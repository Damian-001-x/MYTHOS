import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSampleWorkspace } from '../../src/lib/archive';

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
let cloudId: string;
let activeShare: string;
let expiredShare: string;

async function actAs(id: string) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  await db.exec('set role authenticated');
}

describe('server-enforced admin access and assistant quota', () => {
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
        ('${admin}', 'Omnigodxgamez@gmail.com', null),
        ('${owner}', 'owner@example.invalid', now()),
        ('${other}', 'other@example.invalid', now());
    `);
    await db.exec(migrations);
  }, 30000);
  afterAll(async () => {
    await db?.close();
  });

  it('requires the designated database account to have a confirmed email', async () => {
    await actAs(admin);
    expect(
      (await db.query<{ allowed: boolean }>('select public.mythos_is_super_admin() as allowed')).rows[0]
        .allowed,
    ).toBe(false);
    await expect(db.query('select public.mythos_admin_overview()')).rejects.toThrow(/access denied/);
    await expect(db.query('select public.mythos_claim_ai_request()')).rejects.toThrow(/confirmed account/);
    await db.exec('reset role');
    await db.query('update auth.users set email_confirmed_at = now() where id = $1::uuid', [admin]);
    await actAs(admin);
    expect(
      (await db.query<{ allowed: boolean }>('select public.mythos_is_super_admin() as allowed')).rows[0]
        .allowed,
    ).toBe(true);

    // A client-controlled email claim cannot confer administrator status.
    await actAs(other);
    await db.query("select set_config('request.jwt.claim.email', 'omnigodxgamez@gmail.com', false)");
    expect(
      (await db.query<{ allowed: boolean }>('select public.mythos_is_super_admin() as allowed')).rows[0]
        .allowed,
    ).toBe(false);
    await expect(db.query('select public.mythos_admin_overview()')).rejects.toThrow(/access denied/);
    await expect(db.query('select public.mythos_admin_cleanup_expired_shares()')).rejects.toThrow(
      /access denied/,
    );
    await expect(db.query('select public.mythos_admin_set_ai_enabled(false)')).rejects.toThrow(
      /access denied/,
    );
    await expect(db.query('select * from public.mythos_admin_controls')).rejects.toThrow(/permission denied/);
    await expect(db.query('select * from public.mythos_admin_audit')).rejects.toThrow(/permission denied/);
    await expect(db.query('select * from public.mythos_ai_usage')).rejects.toThrow(/permission denied/);
    await expect(db.query('select public.mythos_save_universe_v3_internal(null,null,null)')).rejects.toThrow(
      /permission denied/,
    );
    await db.exec('reset role; set role anon');
    await expect(db.query('select public.mythos_admin_overview()')).rejects.toThrow(/permission denied/);
  });

  it('exposes operational counts but not private archive contents or share tokens', async () => {
    const workspace = createSampleWorkspace();
    workspace.universe.name = 'PRIVATE_UNIVERSE_NAME';
    workspace.entries[0].body = 'PRIVATE_LORE_MARKER';
    await actAs(owner);
    const created = await db.query<{ result: { id: string; revision: number } }>(
      'select public.mythos_save_universe(null, null, $1::jsonb) as result',
      [JSON.stringify(workspace)],
    );
    cloudId = created.rows[0].result.id;
    for (const which of ['active', 'expired']) {
      const share = await db.query<{ result: { id: string } }>(
        'select public.mythos_create_share($1::uuid, 1, $2::text[], false, 1) as result',
        [cloudId, [workspace.entries[0].id]],
      );
      if (which === 'active') activeShare = share.rows[0].result.id;
      else expiredShare = share.rows[0].result.id;
    }
    await db.exec('reset role');
    await db.query(
      "update public.mythos_shares set expires_at = now() - interval '1 minute' where id = $1::uuid",
      [expiredShare],
    );
    await actAs(admin);
    const result = await db.query<{ result: Record<string, unknown> }>(
      'select public.mythos_admin_overview() as result',
    );
    const snapshot = result.rows[0].result;
    expect(snapshot).toMatchObject({
      accounts: 3,
      confirmed_accounts: 3,
      universes: 1,
      entries: 10,
      active_shares: 1,
      expired_shares: 1,
    });
    expect(JSON.stringify(snapshot)).not.toContain('PRIVATE_UNIVERSE_NAME');
    expect(JSON.stringify(snapshot)).not.toContain('PRIVATE_LORE_MARKER');
    expect(JSON.stringify(snapshot)).not.toContain(activeShare);
    expect(JSON.stringify(snapshot)).not.toContain(expiredShare);
    expect(JSON.stringify(snapshot)).toContain('owner@example.invalid');
    expect((await db.query('select * from public.mythos_entries')).rows).toHaveLength(0);
    await expect(db.query('select public.mythos_read_universe($1::uuid)', [cloudId])).rejects.toThrow(
      /access denied/,
    );
  });

  it('cleans up only already-expired shares, with an audit record', async () => {
    await actAs(other);
    await expect(db.query('select public.mythos_admin_cleanup_expired_shares()')).rejects.toThrow(
      /access denied/,
    );
    await actAs(admin);
    const cleanup = await db.query<{ removed: number }>(
      'select public.mythos_admin_cleanup_expired_shares() as removed',
    );
    expect(cleanup.rows[0].removed).toBe(1);
    const overview = await db.query<{
      result: {
        recent_actions: Array<{ action: string; affected: number }>;
        active_shares: number;
        expired_shares: number;
      };
    }>('select public.mythos_admin_overview() as result');
    expect(overview.rows[0].result).toMatchObject({
      active_shares: 1,
      expired_shares: 0,
      recent_actions: [{ action: 'cleanup_expired_shares', affected: 1 }],
    });
    await db.exec('reset role');
    const remaining = await db.query<{ id: string }>('select id from public.mythos_shares');
    expect(remaining.rows.map((row) => row.id)).toEqual([activeShare]);
  });

  it('allows only the verified administrator to pause and resume new AI claims', async () => {
    await actAs(admin);
    await expect(db.query('select public.mythos_admin_set_ai_enabled(null)')).rejects.toThrow(
      /valid AI state/,
    );
    expect(
      (await db.query<{ enabled: boolean }>('select public.mythos_admin_set_ai_enabled(false) as enabled'))
        .rows[0].enabled,
    ).toBe(false);
    await actAs(owner);
    await expect(db.query('select public.mythos_claim_ai_request()')).rejects.toThrow(
      /paused by the administrator/,
    );
    await actAs(admin);
    const paused = await db.query<{
      result: { ai_enabled: boolean; recent_actions: Array<{ action: string }> };
    }>('select public.mythos_admin_overview() as result');
    expect(paused.rows[0].result.ai_enabled).toBe(false);
    expect(paused.rows[0].result.recent_actions.some((action) => action.action === 'pause_ai_requests')).toBe(
      true,
    );
    expect(
      (await db.query<{ enabled: boolean }>('select public.mythos_admin_set_ai_enabled(true) as enabled'))
        .rows[0].enabled,
    ).toBe(true);
  });

  it('counts retained views against the 20 MB limit for a valid legacy save', async () => {
    const workspace = createSampleWorkspace();
    workspace.universe.name = 'PRIVATE_UNIVERSE_NAME';
    workspace.entries[0].body = 'PRIVATE_LORE_MARKER';
    workspace.savedViews = Array.from({ length: 100 }, (_, index) => ({
      id: `view-${index}`,
      name: `View ${index}`,
      page: 'all' as const,
      query: 'q'.repeat(500),
      filterType: 'All types' as const,
      status: 'All statuses' as const,
      tag: '',
      favoritesOnly: false,
      sort: 'Recently edited' as const,
      layout: 'grid' as const,
    }));
    await actAs(owner);
    const saved = await db.query<{ result: { revision: number } }>(
      'select public.mythos_save_universe($1::uuid, 1, $2::jsonb) as result',
      [cloudId, JSON.stringify(workspace)],
    );
    expect(saved.rows[0].result.revision).toBe(2);

    // Produce an otherwise valid schema-2 document just below 20 MB. The
    // retained 100 saved views push its reconstructed schema-3 form over it.
    const legacy = {
      schemaVersion: 2,
      universe: workspace.universe,
      entries: Array.from({ length: 400 }, (_, index) => ({
        ...workspace.entries[0],
        id: `large-${index}`,
        body: 'x'.repeat(49000),
        image: '',
        revisions: [],
      })),
      relationships: [],
      collections: [],
    };
    let encoded = JSON.stringify(legacy);
    await db.exec('reset role');
    const measured = await db.query<{ bytes: number }>('select octet_length($1::jsonb::text) as bytes', [
      encoded,
    ]);
    let extra = 19_980_000 - measured.rows[0].bytes;
    expect(extra).toBeGreaterThanOrEqual(0);
    expect(extra).toBeLessThanOrEqual(400_000);
    for (const entry of legacy.entries) {
      const amount = Math.min(1000, extra);
      entry.body += 'x'.repeat(amount);
      extra -= amount;
    }
    expect(extra).toBe(0);
    encoded = JSON.stringify(legacy);
    const sizes = await db.query<{ bytes: number; combined: number; valid: boolean }>(
      `
      select octet_length($1::jsonb::text) as bytes,
        octet_length(($1::jsonb || jsonb_build_object('schemaVersion', 3, 'savedViews',
          (select jsonb_agg(v.data order by v.position) from public.mythos_saved_views v where v.universe_id = $2::uuid)))::text) as combined,
        public.mythos_valid_workspace($1::jsonb) as valid
    `,
      [encoded, cloudId],
    );
    expect(sizes.rows[0].valid).toBe(true);
    expect(sizes.rows[0].bytes).toBeLessThan(20_000_000);
    expect(sizes.rows[0].combined).toBeGreaterThan(20_000_000);
    await actAs(owner);
    await expect(
      db.query('select public.mythos_save_universe($1::uuid, 2, $2::jsonb)', [cloudId, encoded]),
    ).rejects.toThrow(/retained saved views exceeds 20 MB/);
    const read = await db.query<{
      result: { revision: number; workspace: { savedViews: unknown[]; entries: unknown[] } };
    }>('select public.mythos_read_universe($1::uuid) as result', [cloudId]);
    expect(read.rows[0].result.revision).toBe(2);
    expect(read.rows[0].result.workspace.savedViews).toHaveLength(100);
    expect(read.rows[0].result.workspace.entries).toHaveLength(10);
    const { savedViews: _ignored, ...smallLegacy } = workspace;
    const small = await db.query<{ result: { revision: number } }>(
      'select public.mythos_save_universe($1::uuid, 2, $2::jsonb) as result',
      [cloudId, JSON.stringify({ ...smallLegacy, schemaVersion: 2 })],
    );
    expect(small.rows[0].result.revision).toBe(3);
  }, 120_000);

  it('enforces per-account and global daily AI budgets without leaking usage tables', async () => {
    await actAs(owner);
    for (let remaining = 9; remaining >= 0; remaining--) {
      const result = await db.query<{ result: { remaining: number } }>(
        'select public.mythos_claim_ai_request() as result',
      );
      expect(result.rows[0].result.remaining).toBe(remaining);
    }
    await expect(db.query('select public.mythos_claim_ai_request()')).rejects.toThrow(
      /daily AI request limit/,
    );
    await db.exec('reset role');
    const budget = await db.query<{ requests: number }>('select requests from public.mythos_ai_budget');
    expect(budget.rows[0].requests).toBe(10); // the rejected claim rolled back
    await db.exec('update public.mythos_ai_budget set requests = 100');
    await actAs(admin);
    await expect(db.query('select public.mythos_claim_ai_request()')).rejects.toThrow(/daily AI budget/);
    await db.exec('reset role');
    await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1::uuid", [
      admin,
    ]);
    await actAs(admin);
    expect(
      (await db.query<{ allowed: boolean }>('select public.mythos_is_super_admin() as allowed')).rows[0]
        .allowed,
    ).toBe(false);
    await expect(db.query('select public.mythos_claim_ai_request()')).rejects.toThrow(/confirmed account/);
    await expect(db.query('select public.mythos_admin_overview()')).rejects.toThrow(/access denied/);
  });
});
