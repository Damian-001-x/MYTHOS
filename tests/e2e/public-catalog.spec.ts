import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { snapshotEntry, type Workspace } from '../../src/lib/archive';
import { openLocalArchive } from './helpers';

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
const universeId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const publicId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

type Remote = { revision: number; workspace: Workspace };
type PublicPage = {
  id: string;
  title: string;
  description: string;
  entry_count: number;
  published_at: string;
  updated_at: string;
  snapshot: { name: string; description: string; entries: ReturnType<typeof snapshotEntry>[] };
};

async function mockCloud(page: Page) {
  let remote: Remote | null = null;
  let publication: PublicPage | null = null;
  let version: string | null = null;
  let versionSerial = 0;
  const nextVersion = () => `cccccccc-cccc-4ccc-8ccc-${(++versionSerial).toString(16).padStart(12, '0')}`;
  let publishAttempts = 0;
  let failCatalog = false;
  await page.route(`${endpoint}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    const json = (body: unknown, status = 200) =>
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
    if (path === '/auth/v1/token')
      return json({
        access_token: 'mock.header.signature',
        refresh_token: 'mock-refresh',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user,
      });
    if (path === '/auth/v1/user') return json(user);
    if (path === '/rest/v1/mythos_universes')
      return json(
        remote
          ? [
              {
                id: universeId,
                revision: remote.revision,
                name: remote.workspace.universe.name,
                updated_at: new Date().toISOString(),
              },
            ]
          : [],
      );
    if (path === '/rest/v1/rpc/mythos_list_shares') return json([]);
    if (path === '/rest/v1/rpc/mythos_read_universe') {
      if (!remote) return json({ code: '42501', message: 'Universe not found or access denied' }, 403);
      return json({ id: universeId, revision: remote.revision, workspace: remote.workspace });
    }
    if (path === '/rest/v1/rpc/mythos_save_universe') {
      const body = route.request().postDataJSON() as {
        p_id: string | null;
        p_expected_revision: number | null;
        p_workspace: Workspace;
      };
      if (body.p_id && (!remote || body.p_expected_revision !== remote.revision))
        return json({ code: '40001', message: 'VERSION_CONFLICT' }, 409);
      remote = {
        revision: body.p_id ? remote!.revision + 1 : 1,
        workspace: structuredClone(body.p_workspace),
      };
      return json({ id: universeId, revision: remote.revision });
    }
    if (path === '/rest/v1/rpc/mythos_my_publication') {
      if (!remote) return json({ code: '42501', message: 'Universe not found or access denied' }, 403);
      if (!publication) return json({ version, publication: null });
      const { snapshot: _snapshot, ...metadata } = publication;
      return json({ version, publication: metadata });
    }
    if (path === '/rest/v1/rpc/mythos_publish_universe') {
      publishAttempts += 1;
      const body = route.request().postDataJSON() as {
        p_universe_id: string;
        p_expected_revision: number;
        p_expected_publication_version: string | null;
        p_title: string;
        p_description: string;
        p_entry_ids: string[];
        p_include_images: boolean;
      };
      if (!remote || body.p_universe_id !== universeId || body.p_expected_revision !== remote.revision)
        return json({ code: '40001', message: 'VERSION_CONFLICT' }, 409);
      if (body.p_expected_publication_version !== version)
        return json({ code: '40001', message: 'PUBLICATION_CONFLICT' }, 409);
      const entries = remote.workspace.entries
        .filter((entry) => body.p_entry_ids.includes(entry.id) && !entry.archivedAt)
        .map((entry) => ({
          ...snapshotEntry(entry),
          id: entry.id,
          image: body.p_include_images ? entry.image : '',
        }));
      if (!entries.length || entries.length !== body.p_entry_ids.length)
        return json({ code: '22023', message: 'Invalid selection' }, 400);
      const now = new Date().toISOString();
      publication = {
        id: publicId,
        title: body.p_title,
        description: body.p_description,
        entry_count: entries.length,
        published_at: publication?.published_at ?? now,
        updated_at: now,
        snapshot: { name: body.p_title, description: body.p_description, entries },
      };
      version = nextVersion();
      const { snapshot: _snapshot, ...metadata } = publication;
      return json({ ...metadata, version });
    }
    if (path === '/rest/v1/rpc/mythos_unpublish_universe') {
      const body = route.request().postDataJSON() as { p_id: string; p_expected_version: string };
      if (!publication || body.p_id !== publication.id)
        return json({ code: '42501', message: 'Publication not found' }, 403);
      if (body.p_expected_version !== version)
        return json({ code: '40001', message: 'PUBLICATION_CONFLICT' }, 409);
      publication = null;
      version = nextVersion();
      return json(version);
    }
    if (path === '/rest/v1/rpc/mythos_search_publications') {
      if (failCatalog) return json({ message: 'Offline' }, 503);
      const body = route.request().postDataJSON() as { p_query: string; p_offset: number };
      const matches =
        publication &&
        `${publication.title} ${publication.description}`.toLowerCase().includes(body.p_query.toLowerCase());
      const items =
        matches && body.p_offset === 0 && publication
          ? [(({ snapshot: _snapshot, ...meta }) => meta)(publication)]
          : [];
      return json({ items, has_more: false });
    }
    if (path === '/rest/v1/rpc/mythos_read_publication') {
      const body = route.request().postDataJSON() as { p_id: string };
      return json(publication && body.p_id === publication.id ? publication.snapshot : null);
    }
    return json({ message: `Unexpected mock request: ${method} ${path}` }, 404);
  });
  return {
    get publication() {
      return publication;
    },
    get publishAttempts() {
      return publishAttempts;
    },
    changeRemotely() {
      if (!remote) throw new Error('No cloud universe');
      remote.revision += 1;
    },
    publishElsewhere() {
      if (!remote) throw new Error('No cloud universe');
      const now = new Date().toISOString();
      const entry = remote.workspace.entries[1];
      publication = {
        id: publicId,
        title: 'Changed elsewhere',
        description: '',
        entry_count: 1,
        published_at: publication?.published_at ?? now,
        updated_at: now,
        snapshot: {
          name: 'Changed elsewhere',
          description: '',
          entries: [{ ...snapshotEntry(entry), id: entry.id, image: '' }],
        },
      };
      version = nextVersion();
    },
    setCatalogFailure(value: boolean) {
      failCatalog = value;
    },
  };
}

async function signInAndConnect(page: Page) {
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(`Signed in as ${user.email}`)).toBeVisible();
  await page.getByRole('button', { name: 'Save local archive as a new cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Manage public page' }).click();
  await expect(page.getByText('This universe is not published.')).toBeVisible();
}

test('requires review and confirmation, then publishes only the selected snapshot and can unpublish it', async ({
  page,
}) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await signInAndConnect(page);
  expect(cloud.publication).toBeNull();
  const area = page.getByRole('region', { name: 'Public universe page' });
  await area.getByLabel('Public title', { exact: true }).fill('The Moonlit Atlas');
  await area
    .getByRole('textbox', { name: 'Public description', exact: true })
    .fill('A carefully selected public story.');
  const publish = area.getByRole('button', { name: 'Publish public snapshot' });
  await expect(publish).toBeDisabled();
  const picker = area.getByRole('group', { name: 'Select entries to publish' });
  await picker.getByLabel(/Elowen Veyr/).check();
  await expect(area.getByText('1 of 100 entries selected.')).toBeVisible();
  await expect(area.getByRole('heading', { name: 'Review selected entries' })).toBeVisible();
  const review = area.getByLabel(/I have reviewed the public title/);
  await review.check();
  await expect(publish).toBeEnabled();
  await area.getByRole('textbox', { name: 'Public description', exact: true }).fill('A revised description.');
  await expect(review).not.toBeChecked();
  await expect(publish).toBeDisabled();
  await review.check();
  const accessibility = await new AxeBuilder({ page })
    .include('.public-form')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  await publish.click();
  await expect(area.getByText(/Your public snapshot is published/)).toBeVisible();
  expect(cloud.publishAttempts).toBe(1);
  expect(cloud.publication?.entry_count).toBe(1);
  expect(JSON.stringify(cloud.publication?.snapshot)).not.toContain('revisions');
  expect(JSON.stringify(cloud.publication?.snapshot)).not.toContain('favorite');
  expect(JSON.stringify(cloud.publication?.snapshot)).not.toContain('The Aetherian Chronicles');
  expect(cloud.publication?.snapshot.entries[0].image).toBe('');
  await expect(area.getByLabel('Public page link')).toHaveValue(new RegExp(`#public/${publicId}$`));

  await page.goto('/#discover');
  await expect(page.getByRole('heading', { name: 'Explore public universes' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'The Moonlit Atlas' })).toBeVisible();
  await page.getByLabel('Search public titles and descriptions').fill('not a match');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByText('No public universes match this search.')).toBeVisible();
  await page.getByLabel('Search public titles and descriptions').fill('moonlit');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('link', { name: 'Explore this universe' }).click();
  await expect(page.getByRole('heading', { name: 'The Moonlit Atlas' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Elowen Veyr' })).toBeVisible();
  await expect(page.getByText('A revised description.')).toBeVisible();
  await expect(page.getByText('A PUBLIC READ-ONLY SNAPSHOT')).toBeVisible();
  await page.getByLabel('Search published entries').fill('not a match');
  await expect(page.getByText('No published entries match your search.')).toBeVisible();

  await page.goto('/#settings');
  await page.getByRole('button', { name: 'Reconnect previous cloud universe' }).click();
  await expect(page.getByText('Saved to cloud', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Manage public page' }).click();
  await expect(page.getByText('Currently published: The Moonlit Atlas')).toBeVisible();
  await page.getByRole('button', { name: 'Unpublish' }).click();
  await expect(page.getByText('The public page has been unpublished.')).toBeVisible();
  await page.goto(`/#public/${publicId}`);
  await expect(page.getByRole('heading', { name: 'Public page unavailable' })).toBeVisible();
  await page.getByRole('link', { name: 'Browse public universes' }).click();
  await expect(page.getByText('No public universes match this search.')).toBeVisible();
});

test('rejects a stale cloud revision without publishing', async ({ page }) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await signInAndConnect(page);
  const area = page.getByRole('region', { name: 'Public universe page' });
  await area.getByLabel('Public title', { exact: true }).fill('A stale snapshot');
  await area
    .getByRole('group', { name: 'Select entries to publish' })
    .getByLabel(/Elowen Veyr/)
    .check();
  await area.getByLabel(/I have reviewed the public title/).check();
  cloud.changeRemotely();
  await area.getByRole('button', { name: 'Publish public snapshot' }).click();
  await expect(area.getByRole('alert')).toContainText('newer cloud version');
  expect(cloud.publication).toBeNull();
});

test('a stale publication cannot be replaced or unpublished without refreshing and reviewing again', async ({
  page,
}) => {
  const cloud = await mockCloud(page);
  page.on('dialog', (dialog) => dialog.accept());
  await signInAndConnect(page);
  const area = page.getByRole('region', { name: 'Public universe page' });
  await area.getByLabel('Public title', { exact: true }).fill('My selected snapshot');
  await area
    .getByRole('group', { name: 'Select entries to publish' })
    .getByLabel(/Elowen Veyr/)
    .check();
  const review = area.getByLabel(/I have reviewed the public title/);
  await review.check();
  cloud.publishElsewhere();
  await area.getByRole('button', { name: 'Publish public snapshot' }).click();
  await expect(area.getByRole('alert')).toContainText('public page changed elsewhere');
  expect(cloud.publication?.title).toBe('Changed elsewhere');
  await area.getByRole('button', { name: 'Refresh public status' }).click();
  await expect(area.getByText('Currently published: Changed elsewhere')).toBeVisible();
  await expect(review).not.toBeChecked();
  await expect(area.getByRole('button', { name: 'Update public snapshot' })).toBeDisabled();
  await review.check();
  await area.getByRole('button', { name: 'Update public snapshot' }).click();
  await expect(area.getByText(/Your public snapshot is published/)).toBeVisible();
  expect(cloud.publication?.title).toBe('My selected snapshot');
  cloud.publishElsewhere();
  await area.getByRole('button', { name: 'Unpublish' }).click();
  await expect(area.getByRole('alert')).toContainText('public page changed elsewhere');
  expect(cloud.publication?.title).toBe('Changed elsewhere');
  await area.getByRole('button', { name: 'Refresh public status' }).click();
  await expect(area.getByText('Currently published: Changed elsewhere')).toBeVisible();
  await area.getByRole('button', { name: 'Unpublish' }).click();
  await expect(area.getByText('The public page has been unpublished.')).toBeVisible();
  expect(cloud.publication).toBeNull();
});

test('an anonymous mobile visitor can browse, recover from an outage and return to the welcome page', async ({
  page,
}) => {
  const cloud = await mockCloud(page);
  cloud.setCatalogFailure(true);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/#discover');
  await expect(page.getByRole('alert')).toContainText('Could not load public universes');
  cloud.setCatalogFailure(false);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('No public universes match this search.')).toBeVisible();
  const accessibility = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  await page.getByRole('link', { name: 'Return to MYTHOS' }).click();
  await expect(page.getByRole('button', { name: 'Continue with a local archive' })).toBeVisible();
});
