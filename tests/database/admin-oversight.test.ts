import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

async function actAs(id: string) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  await db.exec('set role authenticated');
}

async function search(query = '', status = 'all', offset = 0) {
  return (
    await db.query<{
      result: {
        items: Array<{
          id: string;
          email: string | null;
          confirmed: boolean;
          suspended: boolean;
          protected: boolean;
          ban_source: string;
        }>;
        has_more: boolean;
      };
    }>('select public.mythos_admin_search_accounts($1,$2,$3) as result', [query, status, offset])
  ).rows[0].result;
}

async function change(id: string, email: string | null, suspended: boolean) {
  return (
    await db.query<{ result: { changed: boolean; suspended: boolean; banned_until: string | null } }>(
      'select public.mythos_admin_set_account_suspended($1::uuid,$2,$3) as result',
      [id, email, suspended],
    )
  ).rows[0].result;
}

describe('administrative oversight and account suspension', () => {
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
        ('${owner}', 'owner@example.invalid', now()),
        ('${other}', 'other@example.invalid', now());
    `);
    await db.exec(migrations);
  }, 30_000);
  beforeEach(async () => {
    await db.exec(`
      reset role;
      truncate public.mythos_universes cascade;
      truncate public.mythos_ai_usage, public.mythos_ai_budget, public.mythos_admin_audit,
        public.mythos_admin_suspensions restart identity;
      delete from auth.users where id not in ('${admin}', '${owner}', '${other}');
      update auth.users set email_confirmed_at = now(), banned_until = null,
        created_at = now(), last_sign_in_at = null;
      update auth.users set email = 'omnigodxgamez@gmail.com' where id = '${admin}';
      update auth.users set email = 'owner@example.invalid' where id = '${owner}';
      update auth.users set email = 'other@example.invalid' where id = '${other}';
    `);
  });
  afterAll(async () => {
    await db?.close();
  });

  it('server-authorizes every oversight endpoint and hides internal tables and wrappers', async () => {
    await actAs(owner);
    for (const sql of [
      "select public.mythos_admin_search_accounts('', 'all', 0)",
      'select public.mythos_admin_diagnostics()',
      "select public.mythos_admin_audit_history(null, 'all')",
      'select public.mythos_admin_cleanup_stale_ai_usage()',
      `select public.mythos_admin_set_account_suspended('${other}', 'other@example.invalid', true)`,
      `select public.mythos_admin_release_suspension_record('${other}', 'other@example.invalid')`,
    ]) {
      await expect(db.query(sql)).rejects.toThrow(/Administrator access denied/);
    }
    await expect(db.query('select * from public.mythos_admin_suspensions')).rejects.toThrow(
      /permission denied/,
    );
    await expect(db.query('select * from public.mythos_admin_audit')).rejects.toThrow(/permission denied/);
    for (const sql of [
      'select public.mythos_read_universe_active_internal(null)',
      'select public.mythos_save_universe_active_internal(null, null, null)',
      'select public.mythos_delete_universe_active_internal(null, null)',
      'select public.mythos_create_share_active_internal(null, null, null, null, null)',
      'select public.mythos_list_shares_active_internal(null)',
      'select public.mythos_revoke_share_active_internal(null)',
    ]) {
      await expect(db.query(sql)).rejects.toThrow(/permission denied/);
    }
    await db.exec('reset role; set role anon');
    await expect(db.query('select public.mythos_admin_diagnostics()')).rejects.toThrow(/permission denied/);
    await expect(db.query("select public.mythos_admin_search_accounts('', 'all', 0)")).rejects.toThrow(
      /permission denied/,
    );
  });

  it('searches all accounts with literal matching, status filters, bounded pages, and protected admin status', async () => {
    await db.exec(`
      insert into auth.users(id, email, email_confirmed_at, created_at)
      select gen_random_uuid(), 'Member-' || lpad(n::text, 2, '0') || '@example.invalid',
        case when n % 2 = 0 then now() else null end, now() - make_interval(days => n)
      from generate_series(1,30) n;
      update auth.users set banned_until = now() + interval '1 day' where id = '${other}';
    `);
    await actAs(admin);
    const first = await search('MEMBER-');
    const second = await search('member-', 'all', 25);
    expect(first.items).toHaveLength(25);
    expect(first.has_more).toBe(true);
    expect(second.items).toHaveLength(5);
    expect(second.has_more).toBe(false);
    expect(new Set([...first.items, ...second.items].map((item) => item.id)).size).toBe(30);
    expect((await search('member-30')).items[0].email).toBe('Member-30@example.invalid');
    expect((await search('%')).items).toHaveLength(0); // SQL wildcards stay literal.
    expect((await search('member-', 'unconfirmed')).items).toHaveLength(15);
    expect((await search('', 'suspended')).items).toMatchObject([
      { id: other, suspended: true, ban_source: 'external' },
    ]);
    expect((await search('omnigodx')).items).toMatchObject([{ id: admin, protected: true }]);
    await expect(search('', 'unknown')).rejects.toThrow(/Invalid account search/);
    await expect(search('x'.repeat(101))).rejects.toThrow(/Invalid account search/);
    await expect(search('', 'all', -1)).rejects.toThrow(/Invalid account search/);
  });

  it('blocks new owner RLS and RPC requests even with the same JWT, without deleting data or public shares', async () => {
    const workspace = createSampleWorkspace();
    workspace.universe.name = 'PRIVATE_UNIVERSE_MARKER';
    workspace.entries[0].body = 'PRIVATE_LORE_MARKER';
    workspace.savedViews = [
      {
        id: 'view',
        name: 'Private view',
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
    const saved = await db.query<{ result: { id: string } }>(
      'select public.mythos_save_universe(null, null, $1::jsonb) as result',
      [JSON.stringify(workspace)],
    );
    const cloudId = saved.rows[0].result.id;
    const share = await db.query<{ result: { id: string } }>(
      'select public.mythos_create_share($1::uuid, 1, $2::text[], false, 1) as result',
      [cloudId, [workspace.entries[0].id]],
    );
    const shareId = share.rows[0].result.id;
    expect((await db.query('select * from public.mythos_universes')).rows).toHaveLength(1);

    await actAs(admin);
    const result = await change(owner, 'owner@example.invalid', true);
    expect(result).toMatchObject({ changed: true, suspended: true });
    expect(result.banned_until).toBeTruthy();
    expect(await change(owner, 'owner@example.invalid', true)).toMatchObject({ changed: false });
    expect((await search('owner@')).items).toMatchObject([
      { id: owner, suspended: true, ban_source: 'console' },
    ]);
    await expect(db.query('select public.mythos_read_universe($1::uuid)', [cloudId])).rejects.toThrow(
      /access denied/,
    );

    // Same request.jwt.claim.sub as before: no reliance on the token expiring.
    await actAs(owner);
    for (const table of [
      'mythos_universes',
      'mythos_entries',
      'mythos_revisions',
      'mythos_relationships',
      'mythos_collections',
      'mythos_collection_entries',
      'mythos_saved_views',
    ]) {
      expect((await db.query(`select * from public.${table}`)).rows).toHaveLength(0);
    }
    for (const [sql, values] of [
      ['select public.mythos_read_universe($1::uuid)', [cloudId]],
      ['select public.mythos_save_universe(null, null, null)', []],
      ['select public.mythos_delete_universe($1::uuid, 1)', [cloudId]],
      ['select public.mythos_create_share($1::uuid, 1, null, false, 1)', [cloudId]],
      ['select public.mythos_list_shares($1::uuid)', [cloudId]],
      ['select public.mythos_revoke_share($1::uuid)', [shareId]],
      ["select public.mythos_claim_ai_request_for_provider('gemini')", []],
      ['select public.mythos_ai_availability()', []],
      ['select public.mythos_ai_slot_status()', []],
    ] as Array<[string, string[]]>) {
      await expect(db.query(sql, values)).rejects.toThrow(/suspended|confirmed account/);
    }
    await db.exec('reset role; set role anon');
    const publicShare = await db.query<{ result: unknown }>(
      'select public.mythos_read_share($1::uuid) as result',
      [shareId],
    );
    expect(JSON.stringify(publicShare.rows[0].result)).toContain('PRIVATE_LORE_MARKER');

    await actAs(admin);
    const diagnostic = (
      await db.query<{ result: unknown }>('select public.mythos_admin_diagnostics() as result')
    ).rows[0].result;
    expect(JSON.stringify(diagnostic)).not.toMatch(/PRIVATE_UNIVERSE_MARKER|PRIVATE_LORE_MARKER/);
    expect(JSON.stringify(diagnostic)).not.toContain(shareId);
    expect(await change(owner, 'owner@example.invalid', false)).toMatchObject({
      changed: true,
      suspended: false,
      banned_until: null,
    });
    const history = (
      await db.query<{ result: { items: Array<{ action: string; target_user_id: string }> } }>(
        "select public.mythos_admin_audit_history(null, 'accounts') as result",
      )
    ).rows[0].result;
    expect(history.items.map((item) => item.action)).toEqual(['reactivate_account', 'suspend_account']);
    expect(history.items.every((item) => item.target_user_id === owner)).toBe(true);

    await actAs(owner);
    expect((await db.query('select * from public.mythos_universes')).rows).toHaveLength(1);
    const restored = await db.query<{ result: { workspace: { universe: { name: string } } } }>(
      'select public.mythos_read_universe($1::uuid) as result',
      [cloudId],
    );
    expect(restored.rows[0].result.workspace.universe.name).toBe('PRIVATE_UNIVERSE_MARKER');
  });

  it('protects the admin, stale email targets, external bans, and console bans changed outside the console', async () => {
    await actAs(admin);
    await expect(change(admin, 'omnigodxgamez@gmail.com', true)).rejects.toThrow(/protected/);
    await expect(change(owner, 'old-email@example.invalid', true)).rejects.toThrow(/Account changed/);
    await db.exec('reset role');
    await db.query("update auth.users set banned_until = now() + interval '2 days' where id = $1::uuid", [
      other,
    ]);
    await actAs(admin);
    await expect(change(other, 'other@example.invalid', true)).rejects.toThrow(
      /managed or changed elsewhere/,
    );
    await expect(change(other, 'other@example.invalid', false)).rejects.toThrow(
      /managed or changed elsewhere/,
    );
    await change(owner, 'owner@example.invalid', true);
    await expect(
      db.query('select public.mythos_admin_release_suspension_record($1::uuid,$2)', [
        owner,
        'owner@example.invalid',
      ]),
    ).rejects.toThrow(/has not changed outside/);
    await db.exec('reset role');
    await db.query("update auth.users set banned_until = now() + interval '3 days' where id = $1::uuid", [
      owner,
    ]);
    await actAs(admin);
    expect((await search('owner@')).items[0].ban_source).toBe('changed');
    await expect(change(owner, 'owner@example.invalid', false)).rejects.toThrow(
      /managed or changed elsewhere/,
    );
    await expect(change(owner, 'owner@example.invalid', true)).rejects.toThrow(
      /managed or changed elsewhere/,
    );
    await db.exec('reset role');
    const retained = await db.query<{ active: boolean; markers: number }>(
      'select banned_until > now() as active, (select count(*) from public.mythos_admin_suspensions) as markers from auth.users where id = $1::uuid',
      [owner],
    );
    expect(retained.rows[0]).toMatchObject({ active: true, markers: 1 });
    await actAs(admin);
    await expect(
      db.query('select public.mythos_admin_release_suspension_record($1::uuid,$2)', [
        owner,
        'old-email@example.invalid',
      ]),
    ).rejects.toThrow(/Account changed/);
    expect(
      (
        await db.query<{ result: boolean }>(
          'select public.mythos_admin_release_suspension_record($1::uuid,$2) as result',
          [owner, 'owner@example.invalid'],
        )
      ).rows[0].result,
    ).toBe(true);
    expect((await search('owner@')).items[0]).toMatchObject({ suspended: true, ban_source: 'external' });
    await expect(change(owner, 'owner@example.invalid', false)).rejects.toThrow(
      /managed or changed elsewhere/,
    );
    const history = (
      await db.query<{ result: { items: Array<{ action: string }> } }>(
        "select public.mythos_admin_audit_history(null, 'accounts') as result",
      )
    ).rows[0].result;
    expect(history.items[0].action).toBe('release_suspension_record');
    await db.exec('reset role');
    const afterRelease = await db.query<{ active: boolean; markers: number }>(
      'select banned_until > now() as active, (select count(*) from public.mythos_admin_suspensions) as markers from auth.users where id = $1::uuid',
      [owner],
    );
    expect(afterRelease.rows[0]).toMatchObject({ active: true, markers: 0 });
  });

  it('reports aggregate trends and removes only usage older than the fixed retention window', async () => {
    await db.exec(`
      insert into public.mythos_ai_usage(usage_day, user_id, requests)
      values ((now() at time zone 'UTC')::date - 31, '${owner}', 1),
        ((now() at time zone 'UTC')::date - 30, '${owner}', 2),
        ((now() at time zone 'UTC')::date, '${owner}', 3);
      insert into public.mythos_ai_budget(usage_day, requests)
      values ((now() at time zone 'UTC')::date - 31, 1),
        ((now() at time zone 'UTC')::date - 30, 2),
        ((now() at time zone 'UTC')::date, 3);
      update auth.users set last_sign_in_at = now() where id = '${owner}';
    `);
    await actAs(admin);
    const snapshot = (
      await db.query<{
        result: {
          recent_signins: number;
          stale_ai_user_rows: number;
          stale_ai_day_rows: number;
          archive_storage_bytes: number;
          history: Array<{ day: string; accounts: number; archives: number; ai_claims: number }>;
        };
      }>('select public.mythos_admin_diagnostics() as result')
    ).rows[0].result;
    expect(snapshot).toMatchObject({ recent_signins: 1, stale_ai_user_rows: 1, stale_ai_day_rows: 1 });
    expect(snapshot.archive_storage_bytes).toBeGreaterThanOrEqual(0);
    expect(snapshot.history).toHaveLength(14);
    expect(snapshot.history.at(-1)).toMatchObject({ accounts: 3, ai_claims: 3 });
    expect(
      (await db.query<{ result: unknown }>('select public.mythos_admin_cleanup_stale_ai_usage() as result'))
        .rows[0].result,
    ).toEqual({ user_rows: 1, day_rows: 1 });
    await db.exec('reset role');
    expect((await db.query('select * from public.mythos_ai_usage')).rows).toHaveLength(2);
    expect((await db.query('select * from public.mythos_ai_budget')).rows).toHaveLength(2);
    await actAs(admin);
    const audit = (
      await db.query<{ result: { items: Array<{ action: string; affected: number }> } }>(
        "select public.mythos_admin_audit_history(null, 'maintenance') as result",
      )
    ).rows[0].result;
    expect(audit.items).toMatchObject([{ action: 'cleanup_stale_ai_usage', affected: 2 }]);
  });

  it('pages and filters audit history while allowlisting metadata and excluding private details', async () => {
    await db.exec(`
      insert into public.mythos_admin_audit(actor_id, action, affected, details)
      select '${admin}', 'pause_ai_requests', 1,
        '{"provider":"gemini","secret":"PRIVATE_AUDIT_MARKER"}'::jsonb
      from generate_series(1,30);
      insert into public.mythos_admin_audit(actor_id, action, affected) values ('${admin}', 'cleanup_expired_shares', 2);
    `);
    await actAs(admin);
    const first = (
      await db.query<{ result: { items: Array<{ id: number; details: object }>; next_before: number } }>(
        "select public.mythos_admin_audit_history(null, 'ai') as result",
      )
    ).rows[0].result;
    expect(first.items).toHaveLength(25);
    expect(first.next_before).toBeTruthy();
    expect(first.items[0].details).toEqual({ provider: 'gemini' });
    expect(JSON.stringify(first)).not.toContain('PRIVATE_AUDIT_MARKER');
    const next = (
      await db.query<{ result: { items: Array<{ id: number }>; next_before: number | null } }>(
        "select public.mythos_admin_audit_history($1, 'ai') as result",
        [first.next_before],
      )
    ).rows[0].result;
    expect(next.items).toHaveLength(5);
    expect(next.next_before).toBeNull();
    expect(new Set([...first.items, ...next.items].map((item) => item.id)).size).toBe(30);
    const maintenance = (
      await db.query<{ result: { items: Array<{ action: string }> } }>(
        "select public.mythos_admin_audit_history(null, 'maintenance') as result",
      )
    ).rows[0].result;
    expect(maintenance.items).toMatchObject([{ action: 'cleanup_expired_shares' }]);
    await expect(db.query("select public.mythos_admin_audit_history(null, 'invalid')")).rejects.toThrow(
      /Invalid audit filter/,
    );
  });
});
