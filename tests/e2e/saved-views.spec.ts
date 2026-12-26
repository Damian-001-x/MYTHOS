import { openLocalArchive } from './helpers';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const archiveKey = 'mythos-codex.workspace.v1';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#all');
});

test('saves, restores, updates, deletes, and backs up a named filtered view', async ({ page }) => {
  await page.getByLabel('Filter by entry type').selectOption('Character');
  await page.getByLabel('Filter by tag').selectOption('Starbound');
  await page.getByLabel('Filter by canon status').selectOption('Canon');
  await page.getByLabel('Sort entries').selectOption('Name A–Z');
  await page.getByLabel('Search All entries').fill('Elowen');
  await page.getByRole('button', { name: 'Favorites', exact: true }).click();
  await page.getByRole('button', { name: 'List view' }).click();
  let views = page.getByRole('region', { name: 'Saved views' });
  await views.getByRole('button', { name: 'Save current view' }).click();
  await views.getByRole('textbox', { name: 'Name for saved view' }).fill('Starbound cast');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await expect(views.getByText('Using “Starbound cast”.')).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON backup' }).click();
  const backup = await downloadPromise;
  const contents = JSON.parse(await readFile((await backup.path())!, 'utf8'));
  expect(contents.schemaVersion).toBe(3);
  expect(contents.savedViews).toMatchObject([
    { name: 'Starbound cast', page: 'all', query: 'Elowen', layout: 'list' },
  ]);

  await page.reload();
  views = page.getByRole('region', { name: 'Saved views' });
  await views
    .getByRole('combobox', { name: 'Saved view for this page' })
    .selectOption({ label: 'Starbound cast' });
  await expect(page.getByLabel('Search All entries')).toHaveValue('Elowen');
  await expect(page.getByLabel('Filter by entry type')).toHaveValue('Character');
  await expect(page.getByLabel('Filter by tag')).toHaveValue('Starbound');
  await expect(page.getByLabel('Filter by canon status')).toHaveValue('Canon');
  await expect(page.getByLabel('Sort entries')).toHaveValue('Name A–Z');
  await expect(page.getByRole('button', { name: 'Favorites', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.archive-list-row')).toHaveCount(1);

  await page.getByLabel('Search All entries').fill('Kael');
  await expect(views.getByText('Filters differ from “Starbound cast”.', { exact: false })).toBeVisible();
  await views.getByRole('button', { name: 'Restore view' }).click();
  await expect(page.getByLabel('Search All entries')).toHaveValue('Elowen');
  await expect(views.getByRole('combobox', { name: 'Saved view for this page' })).toBeFocused();
  await page.getByLabel('Search All entries').fill('Kael');
  await views.getByRole('button', { name: 'Save current view' }).click();
  await views.getByRole('textbox', { name: 'Name for saved view' }).fill('starbound cast');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await expect(views.getByRole('alert')).toContainText('already exists');
  await views.getByRole('button', { name: 'Cancel' }).click();
  await views.getByRole('button', { name: 'Update view' }).click();
  await expect(views.getByText('Using “Starbound cast”.')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).savedViews[0].query, archiveKey),
    )
    .toBe('Kael');
  await views.getByRole('button', { name: 'Delete view' }).click();
  await expect(views.getByRole('combobox', { name: 'Saved view for this page' })).toBeDisabled();
  await expect(views.getByRole('button', { name: 'Save current view' })).toBeFocused();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Choose a JSON backup').setInputFiles((await backup.path())!);
  await page.getByRole('dialog').getByRole('button', { name: 'Replace and restore' }).click();
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  views = page.getByRole('region', { name: 'Saved views' });
  await views
    .getByRole('combobox', { name: 'Saved view for this page' })
    .selectOption({ label: 'Starbound cast' });
  await expect(page.getByLabel('Search All entries')).toHaveValue('Elowen');
});

test('combines advanced search conditions and preserves the query in a saved view', async ({ page }) => {
  const query = '? type:Character tag:Starbound -status:Draft linked:"Astral Compass"';
  await page.getByText('Advanced search tips').click();
  await expect(page.getByText(/All conditions must match/)).toBeVisible();
  await page.getByLabel('Search All entries').fill(query);
  await expect(page.locator('.entry-card-main')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Elowen Veyr' })).toBeVisible();
  let views = page.getByRole('region', { name: 'Saved views' });
  await views.getByRole('button', { name: 'Save current view' }).click();
  await views.getByRole('textbox', { name: 'Name for saved view' }).fill('Connected cast');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await expect(views.getByText('Using “Connected cast”.')).toBeVisible();
  await page.getByLabel('Search All entries').fill('? unknown:value');
  await expect(page.getByRole('status').filter({ hasText: 'Unknown search field' })).toBeVisible();
  await expect(page.locator('.entry-card-main')).toHaveCount(0);
  await views.getByRole('button', { name: 'Restore view' }).click();
  await expect(page.getByLabel('Search All entries')).toHaveValue(query);
  await page.reload();
  views = page.getByRole('region', { name: 'Saved views' });
  await views
    .getByRole('combobox', { name: 'Saved view for this page' })
    .selectOption({ label: 'Connected cast' });
  await expect(page.getByLabel('Search All entries')).toHaveValue(query);
  await expect(page.locator('.entry-card-main')).toHaveCount(1);
  const saved = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)!).savedViews[0].query,
    archiveKey,
  );
  expect(saved).toBe(query);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByText('Advanced search tips').click();
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('saves new collection and favorite search conditions without changing archive format', async ({
  page,
}) => {
  const query = '? collection:"The Founding Legends" favorite:true summary:keeper';
  await page.getByLabel('Search All entries').fill(query);
  await expect(page.locator('.entry-card-main')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Elowen Veyr' })).toBeVisible();
  const views = page.getByRole('region', { name: 'Saved views' });
  await views.getByRole('button', { name: 'Save current view' }).click();
  await views.getByRole('textbox', { name: 'Name for saved view' }).fill('Favorite founding keeper');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await page.reload();
  await page
    .getByRole('combobox', { name: 'Saved view for this page' })
    .selectOption({ label: 'Favorite founding keeper' });
  await expect(page.getByLabel('Search All entries')).toHaveValue(query);
  await expect(page.locator('.entry-card-main')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Elowen Veyr' })).toBeVisible();
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).schemaVersion, archiveKey)).toBe(
    3,
  );
});

test('upgrades a schema-two archive and retains a saved tag even after it disappears', async ({ page }) => {
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), archiveKey)).not.toBeNull();
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    archive.schemaVersion = 2;
    delete archive.savedViews;
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  await expect
    .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).schemaVersion, archiveKey))
    .toBe(3);
  await page.getByLabel('Filter by tag').selectOption('Starbound');
  let views = page.getByRole('region', { name: 'Saved views' });
  await views.getByRole('button', { name: 'Save current view' }).click();
  await views.getByRole('textbox', { name: 'Name for saved view' }).fill('Lost tag');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await expect
    .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).savedViews.length, archiveKey))
    .toBe(1);
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    for (const entry of archive.entries) entry.tags = entry.tags.filter((tag: string) => tag !== 'Starbound');
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  views = page.getByRole('region', { name: 'Saved views' });
  await views.getByRole('combobox', { name: 'Saved view for this page' }).selectOption({ label: 'Lost tag' });
  await expect(page.getByLabel('Filter by tag')).toHaveValue('Starbound');
  await expect(page.getByRole('option', { name: 'Starbound (not used by active entries)' })).toHaveCount(1);
  await expect(page.getByText('No entries found')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.locator('.entry-card-main')).toHaveCount(10);
});

test('keeps views page-specific and enforces the archive limit', async ({ page }) => {
  await page.getByRole('button', { name: 'Characters', exact: false }).first().click();
  let views = page.getByRole('region', { name: 'Saved views' });
  await views.getByRole('button', { name: 'Save current view' }).click();
  await views.getByRole('textbox', { name: 'Name for saved view' }).fill('Characters only');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  views = page.getByRole('region', { name: 'Saved views' });
  await expect(views.getByRole('combobox', { name: 'Saved view for this page' })).toBeDisabled();
  await page.getByRole('button', { name: 'Characters', exact: false }).first().click();
  views = page.getByRole('region', { name: 'Saved views' });
  await views
    .getByRole('combobox', { name: 'Saved view for this page' })
    .selectOption({ label: 'Characters only' });
  await expect(views.getByText('Using “Characters only”.')).toBeVisible();

  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    const template = archive.savedViews[0];
    archive.savedViews = Array.from({ length: 100 }, (_, index) => ({
      ...template,
      id: `limit-${index}`,
      name: `View ${index}`,
    }));
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  views = page.getByRole('region', { name: 'Saved views' });
  await views.getByRole('button', { name: 'Save current view' }).click();
  await views.getByRole('textbox', { name: 'Name for saved view' }).fill('One too many');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await expect(views.getByRole('alert')).toContainText('100-saved-view limit');
});

test('canceling destructive actions leaves the saved view unchanged', async ({ page }) => {
  const views = page.getByRole('region', { name: 'Saved views' });
  await page.getByLabel('Search All entries').fill('Elowen');
  await views.getByRole('button', { name: 'Save current view' }).click();
  await views.getByRole('textbox', { name: 'Name for saved view' }).fill('Keep me');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await page.getByLabel('Search All entries').fill('Kael');
  page.removeAllListeners('dialog');
  page.on('dialog', (dialog) => dialog.dismiss());
  await views.getByRole('button', { name: 'Update view' }).click();
  await views.getByRole('button', { name: 'Delete view' }).click();
  await expect(views.getByRole('combobox', { name: 'Saved view for this page' })).toHaveValue(/.+/);
  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).savedViews, archiveKey);
  expect(saved).toHaveLength(1);
  expect(saved[0].query).toBe('Elowen');
  await views.getByRole('button', { name: 'Restore view' }).click();
  await expect(page.getByLabel('Search All entries')).toHaveValue('Elowen');
});

test('the save-view form is accessible and fits a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const views = page.getByRole('region', { name: 'Saved views' });
  await views.getByRole('button', { name: 'Save current view' }).click();
  await expect(views.getByRole('textbox', { name: 'Name for saved view' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(views.getByRole('textbox', { name: 'Name for saved view' })).toHaveCount(0);
  await expect(views.getByRole('button', { name: 'Save current view' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(views.getByRole('textbox', { name: 'Name for saved view' })).toBeFocused();
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('filters UTC creation and edit dates and restores the conditions from a saved view', async ({
  page,
}) => {
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    for (const entry of archive.entries) {
      entry.createdAt = '2020-01-01T00:00:00.000Z';
      entry.updatedAt = '2020-01-01T00:00:00.000Z';
    }
    const first = archive.entries.find((entry: { id: string }) => entry.id === 'el-01');
    first.createdAt = '2024-02-29T23:59:59.999Z';
    first.updatedAt = '2024-03-01T00:00:00.000Z';
    const second = archive.entries.find((entry: { id: string }) => entry.id === 'el-02');
    second.createdAt = '2024-03-01T00:00:00.000Z';
    second.updatedAt = '2024-03-02T00:00:00.000Z';
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  const query = '? created:>=2024-02-29 created:<=2024-03-01 updated:<2024-03-02';
  await page.getByText('Advanced search tips').click();
  await expect(page.getByText(/Filter creation or edit dates using UTC calendar days/)).toBeVisible();
  await page.getByLabel('Search All entries').fill(query);
  await expect(page.locator('.entry-card-main')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Elowen Veyr' })).toBeVisible();
  let views = page.getByRole('region', { name: 'Saved views' });
  await views.getByRole('button', { name: 'Save current view' }).click();
  await views.getByRole('textbox', { name: 'Name for saved view' }).fill('Leap-day edits');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await page.getByLabel('Search All entries').fill('? created:2023-02-29');
  await expect(page.getByRole('status').filter({ hasText: 'valid UTC date' })).toBeVisible();
  await expect(page.locator('.entry-card-main')).toHaveCount(0);
  await views.getByRole('button', { name: 'Restore view' }).click();
  await expect(page.getByLabel('Search All entries')).toHaveValue(query);
  await page.reload();
  views = page.getByRole('region', { name: 'Saved views' });
  await views
    .getByRole('combobox', { name: 'Saved view for this page' })
    .selectOption({ label: 'Leap-day edits' });
  await expect(page.getByLabel('Search All entries')).toHaveValue(query);
  await expect(page.locator('.entry-card-main')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Elowen Veyr' })).toBeVisible();
});
