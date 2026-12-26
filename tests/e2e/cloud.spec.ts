import { openLocalArchive } from './helpers';
import { Buffer } from 'node:buffer';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { snapshotEntry, type Workspace } from '../../src/lib/archive';

const endpoint = 'https://cloud-test.example.invalid';
const user = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'archivist@example.invalid',
  aud: 'authenticated',
  role: 'authenticated',
  app_metadata: {},
  user_metadata: {},
  created_at: '2026-01-01T00:00:00.000Z',
};

type Remote = { id: string; ownerId: string; revision: number; workspace: Workspace };

async function mockCloud(page: Page) {
  let remote: Remote | null = null;
  let actingUser = user;
  let writes = 0;
  let nextReadGate: Promise<void> | null = null;
  let waitingForRead = false;
  let shareCounter = 0;
  const shares: Array<{
    id: string;
    ownerId: string;
    universeId: string;
    created_at: string;
    expires_at: string | null;
    entry_count: number;
    snapshot: unknown;
  }> = [];
  await page.route(`${endpoint}/**`, async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();
    const json = async (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
        headers: { 'access-control-allow-origin': '*' },
      });
    if (method === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': '*',
        },
      });
    if (path === '/auth/v1/token') {
      return json({
        access_token: 'mock.header.signature',
        refresh_token: 'mock-refresh',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: actingUser,
      });
    }
    if (path === '/auth/v1/user') return json(actingUser);
    if (path === '/rest/v1/rpc/mythos_list_shares') {
      const body = route.request().postDataJSON() as { p_universe_id: string };
      return json(
        shares.filter((share) => share.universeId === body.p_universe_id && share.ownerId === actingUser.id),
      );
    }
    if (path === '/rest/v1/rpc/mythos_create_share') {
      const body = route.request().postDataJSON() as {
        p_universe_id: string;
        p_expected_revision: number;
        p_entry_ids: string[];
        p_include_images: boolean;
        p_expiry_days: number;
      };
      if (
        !remote ||
        remote.ownerId !== actingUser.id ||
        remote.id !== body.p_universe_id ||
        remote.revision !== body.p_expected_revision
      )
        return json({ code: '40001', message: 'VERSION_CONFLICT' }, 409);
      const entries = remote.workspace.entries
        .filter((entry) => body.p_entry_ids.includes(entry.id) && !entry.archivedAt)
        .map((entry) => ({
          ...snapshotEntry(entry),
          id: entry.id,
          image: body.p_include_images ? entry.image : '',
        }));
      if (entries.length !== body.p_entry_ids.length || !entries.length)
        return json({ code: '22023', message: 'Invalid selection' }, 400);
      const share = {
        id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(++shareCounter).padStart(12, '0')}`,
        ownerId: actingUser.id,
        universeId: remote.id,
        created_at: new Date().toISOString(),
        expires_at: body.p_expiry_days
          ? new Date(Date.now() + body.p_expiry_days * 86400000).toISOString()
          : null,
        entry_count: entries.length,
        snapshot: { name: remote.workspace.universe.name, entries },
      };
      shares.push(share);
      return json(share);
    }
    if (path === '/rest/v1/rpc/mythos_read_share') {
      const body = route.request().postDataJSON() as { p_id: string };
      return json(shares.find((share) => share.id === body.p_id)?.snapshot ?? null);
    }
    if (path === '/rest/v1/rpc/mythos_revoke_share') {
      const body = route.request().postDataJSON() as { p_id: string };
      const index = shares.findIndex((share) => share.id === body.p_id && share.ownerId === actingUser.id);
      if (index < 0) return json({ code: '42501', message: 'Share not found or access denied' }, 403);
      shares.splice(index, 1);
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
    }
    if (path === '/auth/v1/logout')
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
    if (path === '/rest/v1/mythos_universes') {
      return json(
        remote && remote.ownerId === actingUser.id
          ? [
              {
                id: remote.id,
                revision: remote.revision,
                name: remote.workspace.universe.name,
                updated_at: new Date().toISOString(),
              },
            ]
          : [],
      );
    }
    if (path === '/rest/v1/rpc/mythos_read_universe') {
      if (nextReadGate) {
        const gate = nextReadGate;
        nextReadGate = null;
        waitingForRead = true;
        await gate;
        waitingForRead = false;
      }
      if (!remote || remote.ownerId !== actingUser.id)
        return json({ code: '42501', message: 'Universe not found or access denied' }, 403);
      // The real RPC returns the oldest shape that can represent all stored data.
      const workspace = remote.workspace;
      if (workspace.schemaVersion === 5 && workspace.customTypeDefinitions.length) return json(remote);
      const visualViews = workspace.schemaVersion === 3 ? [] : workspace.visualViews;
      const { savedViews, ...remaining } = workspace;
      const {
        visualViews: _visualViews,
        customTypeDefinitions: _definitions,
        ...legacyWorkspace
      } = remaining as typeof remaining & { visualViews?: unknown; customTypeDefinitions?: unknown };
      return json({
        ...remote,
        workspace: visualViews.length
          ? { ...legacyWorkspace, schemaVersion: 4, savedViews, visualViews }
          : savedViews.length
            ? { ...legacyWorkspace, schemaVersion: 3, savedViews }
            : { ...legacyWorkspace, schemaVersion: 2 },
      });
    }
    if (path === '/rest/v1/rpc/mythos_delete_universe') {
      const body = route.request().postDataJSON() as { p_id: string; p_expected_revision: number };
      if (
        !remote ||
        remote.ownerId !== actingUser.id ||
        remote.id !== body.p_id ||
        remote.revision !== body.p_expected_revision
      )
        return json({ code: '40001', message: 'VERSION_CONFLICT' }, 409);
      remote = null;
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
    }
    if (path === '/rest/v1/rpc/mythos_save_universe') {
      const body = route.request().postDataJSON() as {
        p_id: string | null;
        p_expected_revision: number | null;
        p_workspace: Workspace;
      };
      writes += 1;
      if (
        body.p_id &&
        (!remote ||
          remote.ownerId !== actingUser.id ||
          remote.id !== body.p_id ||
          remote.revision !== body.p_expected_revision)
      ) {
        return json({ code: '40001', message: 'VERSION_CONFLICT', details: null, hint: null }, 409);
      }
      if (
        body.p_id &&
        remote?.workspace.schemaVersion === 5 &&
        remote.workspace.customTypeDefinitions.length &&
        body.p_workspace.schemaVersion !== 5
      )
        return json({ code: '22023', message: 'ARCHIVE_REQUIRES_NEWER_CLIENT' }, 400);
      if (
        body.p_id &&
        remote &&
        remote.workspace.schemaVersion !== 3 &&
        remote.workspace.visualViews.length &&
        body.p_workspace.schemaVersion === 3
      )
        return json({ code: '22023', message: 'ARCHIVE_REQUIRES_NEWER_CLIENT' }, 400);
      remote = {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        ownerId: actingUser.id,
        revision: body.p_id ? remote!.revision + 1 : 1,
        workspace: structuredClone(body.p_workspace),
      };
      return json({ id: remote.id, revision: remote.revision });
    }
    return json({ message: `Unexpected mock request: ${method} ${path}` }, 404);
  });
  return {
    get writes() {
      return writes;
    },
    get remote() {
      return remote;
    },
    get waitingForRead() {
      return waitingForRead;
    },
    setUser(next: typeof user) {
      actingUser = next;
    },
    holdNextRead() {
      let release!: () => void;
      nextReadGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => release();
    },
    changeRemotely() {
      if (!remote) throw new Error('No remote archive');
      remote.revision += 1;
      remote.workspace.universe.name = 'A newer cloud universe';
    },
  };
}

test('requires an explicit upload, autosaves, and protects a newer cloud revision', async ({ page }) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(`Signed in as ${user.email}`)).toBeVisible();
  expect(cloud.writes).toBe(0);
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  expect(cloud.writes).toBe(1);
  expect(cloud.remote?.workspace.universe.name).toBe('The Aetherian Chronicles');

  await page.getByRole('button', { name: 'Characters', exact: false }).first().click();
  await page.locator('.entry-card-main').filter({ hasText: 'Elowen Veyr' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Edit entry' }).click();
  await page.getByRole('dialog').getByLabel('Short description').fill('A cloud-saved detail.');
  await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
  await expect.poll(() => cloud.remote?.revision).toBe(2);
  expect(cloud.remote?.workspace.entries.find((entry) => entry.title === 'Elowen Veyr')?.summary).toBe(
    'A cloud-saved detail.',
  );

  cloud.changeRemotely();
  await page.getByRole('dialog').getByRole('button', { name: 'Edit entry' }).click();
  await page.getByRole('dialog').getByLabel('Short description').fill('An unsynced local detail.');
  await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('alert')).toContainText('newer cloud version');
  expect(cloud.remote?.workspace.universe.name).toBe('A newer cloud universe');
  expect(cloud.remote?.workspace.entries.find((entry) => entry.title === 'Elowen Veyr')?.summary).toBe(
    'A cloud-saved detail.',
  );
  const local = await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'));
  expect(local).toContain('An unsynced local detail.');

  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Review cloud sync' }).click();
  await expect(page.getByText('Cloud conflict', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Refresh list' }).click();
  await page.getByRole('button', { name: 'Open cloud universe A newer cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await expect(page.locator('.universe-switcher')).toContainText('A newer cloud universe');
  const writesAfterOpen = cloud.writes;
  await page.waitForTimeout(1800);
  expect(cloud.writes).toBe(writesAfterOpen);
  await page.getByRole('button', { name: 'Delete cloud universe A newer cloud universe' }).click();
  await expect(page.getByText('No cloud universes yet.')).toBeVisible();
  expect(cloud.remote).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'))).toContain(
    'A newer cloud universe',
  );
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'))).toContain(
    'A newer cloud universe',
  );
});

test('syncs AI-created entries and preserves local changes on a cloud conflict', async ({ page }) => {
  const cloud = await mockCloud(page);
  let generated = 0;
  await page.route('**/api/assistant', async (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ai_enabled: true,
          account_limit: 10,
          global_limit: 100,
          profiles: [
            {
              id: 'gemini-primary',
              provider: 'gemini',
              configured: true,
              enabled: true,
              model: 'gemini-test',
            },
            { id: 'gemini-alternate', provider: 'gemini', configured: false, enabled: true, model: null },
            { id: 'openai', provider: 'openai', configured: false, enabled: true, model: null },
            { id: 'anthropic', provider: 'anthropic', configured: false, enabled: true, model: null },
          ],
        }),
      });
    }
    const body = route.request().postDataJSON() as { profile: string; expectedModel: string };
    generated += 1;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        answer: JSON.stringify({
          entries: [
            {
              title: generated === 1 ? 'The Synced Library' : 'The Local Observatory',
              type: 'Lore',
              summary: 'A new fictional place.',
            },
          ],
        }),
        remaining: 10 - generated,
        profile: body.profile,
        model: body.expectedModel,
      }),
    });
  });
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Assistant', exact: true }).click();
  await page.getByRole('button', { name: 'Create & complete entries' }).click();
  const studio = page.getByRole('dialog', { name: 'Create & complete entries' });
  await expect(studio.getByLabel('AI model')).toContainText('gemini-test');
  await studio.getByLabel('Creative brief').fill('A fictional library.');
  await studio.getByRole('radio', { name: /Automatically save/ }).check();
  await studio.getByRole('checkbox', { name: /I agree to send/ }).check();
  await studio.getByRole('button', { name: 'Generate entries' }).click();
  await expect(studio.getByRole('status').filter({ hasText: '1 new entry added as Draft' })).toBeVisible();
  await expect.poll(() => cloud.remote?.revision).toBe(2);
  await expect(page.locator('.profile-status')).toHaveAttribute('title', 'Saved to cloud');
  expect(cloud.remote?.workspace.entries.find((entry) => entry.title === 'The Synced Library')).toMatchObject(
    {
      type: 'Lore',
      status: 'Draft',
    },
  );

  cloud.changeRemotely();
  await studio.getByLabel('Creative brief').fill('A fictional observatory.');
  await studio.getByRole('checkbox', { name: /I agree to send/ }).check();
  await studio.getByRole('button', { name: 'Generate entries' }).click();
  await expect.poll(() => cloud.writes).toBe(3);
  await expect(page.locator('.profile-status')).toHaveAttribute('title', 'Cloud conflict');
  expect(cloud.remote?.workspace.universe.name).toBe('A newer cloud universe');
  expect(cloud.remote?.workspace.entries.some((entry) => entry.title === 'The Local Observatory')).toBe(
    false,
  );
  const local = await page.evaluate(() => JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!));
  expect(local.entries.some((entry: { title: string }) => entry.title === 'The Local Observatory')).toBe(
    true,
  );
  await studio.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.getByRole('alert')).toContainText('newer cloud version');
});

test('syncs a retargeted connection and preserves its identity after reconnecting', async ({ page }) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  const entriesBefore = structuredClone(cloud.remote!.workspace.entries);
  await page.getByRole('button', { name: 'Characters', exact: false }).first().click();
  await page.locator('.entry-card-main').filter({ hasText: 'Elowen Veyr' }).click();
  const editButton = () =>
    page
      .getByRole('dialog')
      .getByRole('button', { name: 'Edit outgoing guardian of connection with The Astral Compass' });
  await editButton().click();
  let editor = page.getByRole('dialog', { name: 'Edit connection' });
  await editor.getByRole('button', { name: 'Save connection' }).click();
  await expect(page.getByRole('dialog', { name: 'Elowen Veyr' })).toBeVisible();
  await page.waitForTimeout(1700);
  expect(cloud.writes).toBe(1);
  await editButton().click();
  editor = page.getByRole('dialog', { name: 'Edit connection' });
  await editor.getByLabel('Relationship').fill('protects');
  await editor.getByRole('combobox', { name: 'Connected entry', exact: true }).selectOption('world-01');
  await editor.getByRole('button', { name: 'Save connection' }).click();
  await expect.poll(() => cloud.remote?.revision).toBe(2);
  expect(cloud.remote?.workspace.relationships.find((link) => link.id === 'rel-01')).toEqual({
    id: 'rel-01',
    sourceId: 'el-01',
    targetId: 'world-01',
    type: 'protects',
  });
  expect(cloud.remote?.workspace.entries).toEqual(entriesBefore);
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Reconnect previous cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Characters', exact: false }).first().click();
  await page.locator('.entry-card-main').filter({ hasText: 'Elowen Veyr' }).click();
  await expect(page.getByRole('dialog').getByText('protects', { exact: true })).toBeVisible();
  expect(cloud.writes).toBe(2);
});

test('syncs a reordered collection once and retains the order after reconnecting', async ({ page }) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  const original = structuredClone(cloud.remote!.workspace);
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await page.getByRole('button', { name: 'Edit The Founding Legends' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit collection' });
  await editor.getByLabel('Collection entry order').selectOption('event-01');
  await editor.getByRole('button', { name: 'Move earlier' }).click();
  await editor.getByRole('button', { name: 'Move earlier' }).click();
  await page.waitForTimeout(1700);
  expect(cloud.writes).toBe(1);
  expect(cloud.remote?.workspace).toEqual(original);
  await editor.getByRole('button', { name: 'Save collection' }).click();
  await expect.poll(() => cloud.remote?.revision).toBe(2);
  expect(cloud.remote?.workspace.collections[0].entryIds).toEqual(['event-01', 'el-01', 'art-01']);
  expect(cloud.remote?.workspace.entries).toEqual(original.entries);
  expect(cloud.remote?.workspace.relationships).toEqual(original.relationships);
  expect(cloud.remote?.workspace.collections.slice(1)).toEqual(original.collections.slice(1));
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Reconnect previous cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await page
    .getByRole('button', { name: /The Founding Legends/ })
    .first()
    .click();
  await expect(page.locator('.entry-card-main').first()).toContainText('The Sundering of the Veil');
  await page.waitForTimeout(1700);
  expect(cloud.writes).toBe(2);
});

test('does not open a collection editor while a cloud archive is being replaced', async ({ page }) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  const original = structuredClone(cloud.remote!.workspace);
  const release = cloud.holdNextRead();
  await page.getByRole('button', { name: 'Open cloud universe The Aetherian Chronicles' }).click();
  await expect.poll(() => cloud.waitingForRead).toBe(true);
  await page.evaluate(() => {
    window.location.hash = 'collections';
  });
  await page.getByRole('button', { name: 'Edit The Founding Legends' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit collection' })).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Wait for the current cloud operation');
  await page.getByRole('button', { name: 'New collection' }).click();
  await expect(page.getByRole('dialog', { name: 'Create a collection' })).toHaveCount(0);
  release();
  await expect.poll(() => cloud.waitingForRead).toBe(false);
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Edit The Founding Legends' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit collection' })).toBeVisible();
  expect(cloud.writes).toBe(1);
  expect(cloud.remote?.workspace).toEqual(original);
});

test('refuses to save or delete a stale collection after an account change in another tab', async ({
  page,
}) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  const original = structuredClone(cloud.remote!.workspace);
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await page.getByRole('button', { name: 'Edit The Founding Legends' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit collection' });
  await editor.getByLabel('Collection entry order').selectOption('event-01');
  await editor.getByRole('button', { name: 'Move earlier' }).click();
  const second = await page.context().newPage();
  try {
    await mockCloud(second);
    second.on('dialog', (dialog) => dialog.accept());
    await second.goto('/#settings');
    await second.locator('.app-shell').waitFor({ state: 'visible' });
    await expect(second.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await second.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.locator('.sidebar-profile')).toContainText('Local workspace');
    await editor.getByRole('button', { name: 'Save collection' }).click();
    await expect(editor.getByRole('alert')).toContainText('archive or account changed');
    await editor.getByRole('button', { name: 'Delete collection' }).click();
    await expect(editor.getByRole('alert')).toContainText('archive or account changed');
    expect(cloud.writes).toBe(1);
    expect(cloud.remote?.workspace).toEqual(original);
    const local = await page.evaluate(() => JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!));
    expect(local.collections).toEqual(original.collections);
  } finally {
    await second.close();
  }
});

test('queues a confirmed multi-file import as one cloud update and preserves it after reconnecting', async ({
  page,
}) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  const original = structuredClone(cloud.remote!.workspace);
  const inputs = [
    { name: 'one.md', mimeType: 'text/markdown', buffer: Buffer.from('# Cloud Scribe\nFirst notes') },
    { name: 'two.md', mimeType: 'text/markdown', buffer: Buffer.from('# Cloud Ledger\nSecond notes') },
  ];
  await page.getByLabel('Choose multiple Markdown files').setInputFiles(inputs);
  let preview = page.getByRole('dialog', { name: 'Preview Markdown import' });
  await preview.getByRole('button', { name: 'Cancel' }).click();
  await page.waitForTimeout(1700);
  expect(cloud.writes).toBe(1);
  expect(cloud.remote!.workspace).toEqual(original);

  await page.getByLabel('Choose multiple Markdown files').setInputFiles(inputs);
  preview = page.getByRole('dialog', { name: 'Preview Markdown import' });
  await preview.getByLabel('Entry type for file 1').selectOption('Character');
  await preview.getByRole('button', { name: 'Import 2 entries' }).click();
  await expect(page.getByRole('dialog', { name: 'Markdown import report' })).toContainText('2 added');
  await expect.poll(() => cloud.remote?.revision).toBe(2);
  expect(cloud.remote?.workspace.entries.slice(0, 2)).toMatchObject([
    { title: 'Cloud Scribe', type: 'Character', body: 'First notes', status: 'Draft' },
    { title: 'Cloud Ledger', type: 'Lore', body: 'Second notes', status: 'Draft' },
  ]);
  expect(cloud.remote?.workspace.entries.slice(2)).toEqual(original.entries);
  expect(cloud.remote?.workspace.relationships).toEqual(original.relationships);
  expect(cloud.remote?.workspace.collections).toEqual(original.collections);
  await page
    .getByRole('dialog', { name: 'Markdown import report' })
    .getByRole('button', { name: 'Done' })
    .click();
  await page.reload();
  await page.getByRole('button', { name: 'Reconnect previous cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.waitForTimeout(1700);
  expect(cloud.writes).toBe(2);
  const local = await page.evaluate(() => JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!));
  expect(local.entries.slice(0, 2).map((entry: { title: string }) => entry.title)).toEqual([
    'Cloud Scribe',
    'Cloud Ledger',
  ]);
});

test('does not upload a batch when its local persistence fails', async ({ page }) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'mythos-codex.workspace.v1' && value.includes('Cloud quota import'))
        throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  });
  await page
    .getByLabel('Choose multiple Markdown files')
    .setInputFiles([
      { name: 'quota.md', mimeType: 'text/markdown', buffer: Buffer.from('# Cloud quota import\nText') },
    ]);
  await page
    .getByRole('dialog', { name: 'Preview Markdown import' })
    .getByRole('button', { name: 'Import 1 entry' })
    .click();
  await page
    .getByRole('dialog', { name: 'Markdown import report' })
    .getByRole('button', { name: 'Done' })
    .click();
  await expect(page.getByRole('alert')).toContainText('only in memory');
  await page.waitForTimeout(1800);
  expect(cloud.writes).toBe(1);
  expect(JSON.stringify(cloud.remote?.workspace)).not.toContain('Cloud quota import');
});

test('does not import while a different cloud archive is being opened', async ({ page }) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  const release = cloud.holdNextRead();
  await page.getByRole('button', { name: 'Open cloud universe The Aetherian Chronicles' }).click();
  await expect.poll(() => cloud.waitingForRead).toBe(true);
  await page
    .getByLabel('Choose multiple Markdown files')
    .setInputFiles([
      { name: 'pending.md', mimeType: 'text/markdown', buffer: Buffer.from('# Pending cloud import\nText') },
    ]);
  const preview = page.getByRole('dialog', { name: 'Preview Markdown import' });
  await expect(preview.getByRole('alert')).toContainText('Wait for the account or cloud operation');
  await expect(preview.getByRole('button', { name: 'Import 1 entry' })).toBeDisabled();
  release();
  await expect(preview).toHaveCount(0);
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  expect(cloud.writes).toBe(1);
  expect(JSON.stringify(cloud.remote?.workspace)).not.toContain('Pending cloud import');
  expect(await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'))).not.toContain(
    'Pending cloud import',
  );
});

test('reconnects safely after reload and asks before uploading offline edits', async ({ page }) => {
  const cloud = await mockCloud(page);
  let accept = true;
  page.on('dialog', (dialog) => (accept ? dialog.accept() : dialog.dismiss()));
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.reload();
  const reconnect = page.getByRole('button', { name: 'Reconnect previous cloud universe' });
  await expect(reconnect).toBeVisible();
  expect(cloud.writes).toBe(1);
  await reconnect.click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.waitForTimeout(1700);
  expect(cloud.writes).toBe(1);

  // After a second reload, editing locally stays local until reconnection is confirmed.
  await page.reload();
  await expect(reconnect).toBeVisible();
  await page.getByRole('button', { name: 'Characters', exact: false }).first().click();
  await page.locator('.entry-card-main').filter({ hasText: 'Elowen Veyr' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Edit entry' }).click();
  await page.getByRole('dialog').getByLabel('Short description').fill('An offline edit after reload.');
  await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Open archive settings' }).click();
  accept = false;
  await reconnect.click();
  await expect(reconnect).toBeVisible();
  await page.waitForTimeout(1700);
  expect(cloud.writes).toBe(1);
  accept = true;
  await reconnect.click();
  await expect.poll(() => cloud.remote?.revision).toBe(2);
  expect(cloud.remote?.workspace.entries.find((entry) => entry.title === 'Elowen Veyr')?.summary).toBe(
    'An offline edit after reload.',
  );
});

test('syncs saved views, reconnects cleanly, and preserves both sides of a revision conflict', async ({
  page,
}) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  await page.getByLabel('Search All entries').fill('Elowen');
  let views = page.getByRole('region', { name: 'Saved views' });
  await views.getByRole('button', { name: 'Save current view' }).click();
  await views.getByRole('textbox', { name: 'Name for saved view' }).fill('Cloud cast');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await expect.poll(() => cloud.remote?.revision).toBe(2);
  expect(cloud.remote?.workspace.savedViews).toMatchObject([{ name: 'Cloud cast', query: 'Elowen' }]);

  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Reconnect previous cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.waitForTimeout(1700);
  expect(cloud.writes).toBe(2);
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  views = page.getByRole('region', { name: 'Saved views' });
  await views
    .getByRole('combobox', { name: 'Saved view for this page' })
    .selectOption({ label: 'Cloud cast' });
  await expect(page.getByLabel('Search All entries')).toHaveValue('Elowen');

  cloud.changeRemotely();
  await page.getByLabel('Search All entries').fill('Kael');
  await views.getByRole('button', { name: 'Update view' }).click();
  await expect(page.getByRole('alert')).toContainText('newer cloud version');
  expect(cloud.remote?.workspace.savedViews[0].query).toBe('Elowen');
  expect(cloud.remote?.workspace.universe.name).toBe('A newer cloud universe');
  await expect
    .poll(() =>
      page.evaluate(() => JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!).savedViews[0].query),
    )
    .toBe('Kael');
});

test('syncs timeline views and preserves local changes after a cloud conflict', async ({ page }) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: /^Timeline/ }).click();
  await page.getByRole('combobox', { name: 'Tag', exact: true }).selectOption('Order');
  let views = page.getByRole('region', { name: 'Saved timeline views' });
  await views.getByRole('button', { name: 'Save current timeline view' }).click();
  await views.getByLabel('Name for saved timeline view').fill('Cloud timeline');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await expect.poll(() => cloud.remote?.revision).toBe(2);
  expect(cloud.remote?.workspace).toMatchObject({
    schemaVersion: 4,
    visualViews: [{ name: 'Cloud timeline', tag: 'Order' }],
  });

  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Reconnect previous cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: /^Timeline/ }).click();
  views = page.getByRole('region', { name: 'Saved timeline views' });
  await views
    .getByRole('combobox', { name: 'Saved timeline view' })
    .selectOption({ label: 'Cloud timeline' });
  await expect(page.getByRole('combobox', { name: 'Tag', exact: true })).toHaveValue('Order');
  cloud.changeRemotely();
  await page.getByRole('combobox', { name: 'Tag', exact: true }).selectOption('Third Age');
  await views.getByRole('button', { name: 'Update view' }).click();
  await expect(page.getByRole('alert')).toContainText('newer cloud version');
  expect(cloud.remote?.workspace).toMatchObject({ visualViews: [{ name: 'Cloud timeline', tag: 'Order' }] });
  await expect
    .poll(() =>
      page.evaluate(() => JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!).visualViews[0].tag),
    )
    .toBe('Third Age');
});

test('clears the last visual view on the cloud without an older-client write or a false reconnect conflict', async ({
  page,
}) => {
  const cloud = await mockCloud(page);
  const confirmations: string[] = [];
  page.on('dialog', (dialog) => {
    confirmations.push(dialog.message());
    void dialog.accept();
  });
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: /^Timeline/ }).click();
  const views = page.getByRole('region', { name: 'Saved timeline views' });
  await views.getByRole('button', { name: 'Save current timeline view' }).click();
  await views.getByLabel('Name for saved timeline view').fill('Temporary view');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await expect.poll(() => cloud.remote?.revision).toBe(2);
  await views.getByRole('button', { name: 'Delete view' }).click();
  await expect.poll(() => cloud.remote?.revision).toBe(3);
  expect(cloud.remote?.workspace).toMatchObject({ schemaVersion: 4, visualViews: [] });
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  confirmations.length = 0;
  await page.getByRole('button', { name: 'Reconnect previous cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  expect(confirmations).toEqual([]);
  await page.waitForTimeout(1700);
  expect(cloud.writes).toBe(3);
});

test('does not reconnect divergent local edits over a newer cloud version', async ({ page }) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Reconnect previous cloud universe' })).toBeVisible();
  cloud.changeRemotely();
  await page.getByRole('button', { name: 'Characters', exact: false }).first().click();
  await page.locator('.entry-card-main').filter({ hasText: 'Elowen Veyr' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Edit entry' }).click();
  await page.getByRole('dialog').getByLabel('Short description').fill('A different offline edit.');
  await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Open archive settings' }).click();
  await page.getByRole('button', { name: 'Reconnect previous cloud universe' }).click();
  await expect(page.getByRole('alert')).toContainText('cloud version changed');
  expect(cloud.writes).toBe(1);
  expect(cloud.remote?.workspace.universe.name).toBe('A newer cloud universe');
  expect(await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'))).toContain(
    'A different offline edit.',
  );
});

test('does not overwrite browser storage changed while a cloud universe is loading', async ({ page }) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  const release = cloud.holdNextRead();
  await page.getByRole('button', { name: 'Open cloud universe The Aetherian Chronicles' }).click();
  await expect.poll(() => cloud.waitingForRead).toBe(true);
  await page.evaluate(() => {
    const key = 'mythos-codex.workspace.v1';
    const current = JSON.parse(localStorage.getItem(key)!);
    current.universe.name = 'A newer browser version';
    localStorage.setItem(key, JSON.stringify(current));
  });
  release();
  await expect(page.getByRole('alert')).toContainText('Browser storage changed');
  expect(await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'))).toContain(
    'A newer browser version',
  );
  await expect(page.locator('.universe-switcher')).toContainText('The Aetherian Chronicles');
});

test('does not expose a remembered connection to a different account', async ({ page }) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  const other = { ...user, id: '22222222-2222-4222-8222-222222222222', email: 'other@example.invalid' };
  cloud.setUser(other);
  await page.getByLabel('Email address').fill(other.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(`Signed in as ${other.email}`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reconnect previous cloud universe' })).toHaveCount(0);
  await expect(page.getByText('No cloud universes yet.')).toBeVisible();
  expect(cloud.writes).toBe(1);
  await page.getByRole('button', { name: 'Sign out' }).click();
  cloud.setUser(user);
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reconnect previous cloud universe' })).toBeVisible();
  expect(cloud.writes).toBe(1);
});

test('publishes only selected entries as a revocable, anonymous read-only snapshot', async ({ page }) => {
  await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  const sharing = page.getByRole('region', { name: 'Read-only sharing' });
  await sharing.getByRole('checkbox', { name: /Elowen Veyr/ }).check();
  await sharing.getByRole('button', { name: 'Create read-only link' }).click();
  await expect(sharing.getByText('Your read-only snapshot is ready. Copy its link below.')).toBeVisible();
  const link = await sharing.locator('.share-list input').inputValue();
  expect(link).toContain('#share/');
  const browserArchive = await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'));
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'The Aetherian Chronicles' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Elowen Veyr' })).toBeVisible();
  await expect(page.locator('.shared-entry')).toHaveCount(1);
  await expect(page.locator('.shared-cover')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit entry' })).toHaveCount(0);
  const accessibility = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'))).toBe(browserArchive);

  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Reconnect previous cloud universe' }).click();
  await sharing.getByRole('button', { name: 'Revoke link' }).click();
  await expect(sharing.getByText('The link has been revoked.')).toBeVisible();
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Link unavailable' })).toBeVisible();
});

test('clears in-memory recent searches when the signed-in account changes', async ({ page }) => {
  await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  const remember = async (term: string) => {
    await page.keyboard.press('Control+k');
    const search = page.getByRole('dialog', { name: 'Search your archive' });
    await search.getByRole('textbox', { name: 'Search archive' }).fill(term);
    await page.keyboard.press('Escape');
  };
  const expectNoRecents = async () => {
    await page.keyboard.press('Control+k');
    const search = page.getByRole('dialog', { name: 'Search your archive' });
    await expect(search.getByRole('textbox', { name: 'Search archive' })).toBeVisible();
    await expect(search.getByRole('region', { name: 'Recent searches' })).toHaveCount(0);
    await page.keyboard.press('Escape');
  };
  await remember('guest-private-query');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(`Signed in as ${user.email}`)).toBeVisible();
  await expectNoRecents();
  await remember('member-private-query');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expectNoRecents();
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(`Signed in as ${user.email}`)).toBeVisible();
  await expectNoRecents();
});

test('syncs custom templates and preserves an offline edit after a cloud conflict', async ({ page }) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  const settings = page.getByRole('region', { name: 'Custom type templates' });
  await settings.getByRole('button', { name: 'New custom type template' }).click();
  let editor = page.getByRole('dialog', { name: 'New custom type template' });
  await editor.getByLabel('Template name').fill('Cloud vessel');
  await editor.getByLabel(/Suggested detail names/).fill('Crew\nRange');
  await editor.getByRole('button', { name: 'Save template' }).click();
  await expect.poll(() => cloud.remote?.revision).toBe(2);
  expect(cloud.remote?.workspace).toMatchObject({
    schemaVersion: 5,
    customTypeDefinitions: [{ name: 'Cloud vessel', fields: ['Crew', 'Range'] }],
  });

  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Reconnect previous cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  cloud.changeRemotely();
  await settings.getByRole('button', { name: 'Edit Cloud vessel template' }).click();
  editor = page.getByRole('dialog', { name: 'Edit custom type template' });
  await editor.getByLabel(/Suggested detail names/).fill('Crew\nRange\nCargo');
  await editor.getByRole('button', { name: 'Save template' }).click();
  await expect(page.getByRole('alert')).toContainText('newer cloud version');
  expect(cloud.remote?.workspace).toMatchObject({ customTypeDefinitions: [{ fields: ['Crew', 'Range'] }] });
  await expect
    .poll(() =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!).customTypeDefinitions[0].fields,
      ),
    )
    .toEqual(['Crew', 'Range', 'Cargo']);
});

test('clears the last cloud template with v5 and reconnects without a false conflict', async ({ page }) => {
  const cloud = await mockCloud(page);
  const confirmations: string[] = [];
  page.on('dialog', (dialog) => {
    confirmations.push(dialog.message());
    void dialog.accept();
  });
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  const settings = page.getByRole('region', { name: 'Custom type templates' });
  await settings.getByRole('button', { name: 'New custom type template' }).click();
  const editor = page.getByRole('dialog', { name: 'New custom type template' });
  await editor.getByLabel('Template name').fill('Temporary type');
  await editor.getByRole('button', { name: 'Save template' }).click();
  await expect.poll(() => cloud.remote?.revision).toBe(2);
  await settings.getByRole('button', { name: 'Delete Temporary type template' }).click();
  await expect.poll(() => cloud.remote?.revision).toBe(3);
  expect(cloud.remote?.workspace).toMatchObject({
    schemaVersion: 5,
    visualViews: [],
    customTypeDefinitions: [],
  });
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  confirmations.length = 0;
  await page.getByRole('button', { name: 'Reconnect previous cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  expect(confirmations).toEqual([]);
  await page.waitForTimeout(1700);
  expect(cloud.writes).toBe(3);
});

test('syncs collection-card order and keeps local ordering after a cloud conflict', async ({ page }) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  const original = structuredClone(cloud.remote!.workspace);
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  let arrangement = page.locator('.collection-list-order');
  await arrangement.locator('summary').click();
  await arrangement.getByLabel('Collection order').selectOption('col-03');
  await arrangement.getByRole('button', { name: 'Move collection earlier' }).click();
  await expect.poll(() => cloud.remote?.revision).toBe(2);
  expect(cloud.remote?.workspace.collections.map((item) => item.id)).toEqual(['col-01', 'col-03', 'col-02']);
  expect(cloud.remote?.workspace.entries).toEqual(original.entries);
  expect(cloud.remote?.workspace.relationships).toEqual(original.relationships);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Reconnect previous cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await expect(page.locator('.collection-card').nth(1)).toContainText('Places of Power');
  await page.waitForTimeout(1700);
  expect(cloud.writes).toBe(2);
  cloud.changeRemotely();
  arrangement = page.locator('.collection-list-order');
  await arrangement.locator('summary').click();
  await arrangement.getByLabel('Collection order').selectOption('col-03');
  await arrangement.getByRole('button', { name: 'Move collection earlier' }).click();
  await expect(page.getByRole('alert')).toContainText('newer cloud version');
  expect(cloud.remote?.workspace.collections.map((item) => item.id)).toEqual(['col-01', 'col-03', 'col-02']);
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!).collections.map(
          (item: { id: string }) => item.id,
        ),
      ),
    )
    .toEqual(['col-03', 'col-01', 'col-02']);
});

test('clears archive filter and picker state when an account signs out in another tab', async ({ page }) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  await page.getByLabel('Search All entries').fill('private account-only term');
  await page.getByLabel('Filter by canon status').selectOption('Draft');
  await page.getByText('Advanced search tips').click();
  await page.getByLabel('UTC date').fill('2024-02-29');
  await page.getByRole('button', { name: 'Save current view' }).click();
  await page.getByLabel('Name for saved view').fill('unsaved private name');
  const second = await page.context().newPage();
  try {
    await mockCloud(second);
    second.on('dialog', (dialog) => dialog.accept());
    await second.goto('/#settings');
    await second.locator('.app-shell').waitFor({ state: 'visible' });
    await expect(second.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await second.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.locator('.sidebar-profile')).toContainText('Local workspace');
    await expect(page.getByLabel('Search All entries')).toHaveValue('');
    await expect(page.getByLabel('Filter by canon status')).toHaveValue('All statuses');
    await expect(page.getByLabel('Name for saved view')).toHaveCount(0);
    await expect(page.locator('.advanced-search-help')).not.toHaveAttribute('open', '');
    await page.getByText('Advanced search tips').click();
    await expect(page.getByLabel('UTC date')).toHaveValue('');
    expect(cloud.writes).toBe(1);
  } finally {
    await second.close();
  }
});

test('discards an unsaved template on an external account change without changing the archive', async ({
  page,
}) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  const settings = page.getByRole('region', { name: 'Custom type templates' });
  await settings.getByRole('button', { name: 'New custom type template' }).click();
  let editor = page.getByRole('dialog', { name: 'New custom type template' });
  await editor.getByLabel('Template name').fill('Vehicle');
  await editor.getByLabel(/Suggested detail names/).fill('Crew');
  await editor.getByRole('button', { name: 'Save template' }).click();
  await expect.poll(() => cloud.remote?.revision).toBe(2);
  const original = structuredClone(cloud.remote!.workspace);
  await settings.getByRole('button', { name: 'Edit Vehicle template' }).click();
  editor = page.getByRole('dialog', { name: 'Edit custom type template' });
  await editor.getByLabel('Template name').fill('Private unsaved vehicle');
  await editor.getByLabel(/Suggested detail names/).fill('Crew\nUnsaved cargo');
  const second = await page.context().newPage();
  try {
    await mockCloud(second);
    second.on('dialog', (dialog) => dialog.accept());
    await second.goto('/#settings');
    await second.locator('.app-shell').waitFor({ state: 'visible' });
    await expect(second.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await second.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.locator('.sidebar-profile')).toContainText('Local workspace');
    await expect(editor).toHaveCount(0);
    await expect(settings.getByRole('status')).toContainText('Unsaved template edits were discarded');
    await expect(settings.getByRole('button', { name: 'Edit Vehicle template' })).toBeVisible();
    await expect(settings).not.toContainText('Private unsaved vehicle');
    expect(cloud.writes).toBe(2);
    expect(cloud.remote?.workspace).toEqual(original);
    const local = await page.evaluate(() => JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!));
    expect(local.customTypeDefinitions).toEqual([
      { id: original.customTypeDefinitions[0].id, name: 'Vehicle', icon: 'star', fields: ['Crew'] },
    ]);
    await settings.getByRole('button', { name: 'Dismiss' }).click();
    await expect(settings.getByRole('status')).toHaveCount(0);
  } finally {
    await second.close();
  }
});
