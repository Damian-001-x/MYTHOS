import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openLocalArchive } from './helpers';

const archiveKey = 'mythos-codex.workspace.v1';

test('builds date conditions without losing literal search and saves them in a view and backup', async ({
  page,
}) => {
  await openLocalArchive(page, '/#all');
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    for (const entry of archive.entries) {
      entry.createdAt = '2023-01-01T00:00:00.000Z';
      entry.updatedAt = '2023-01-02T00:00:00.000Z';
    }
    const keeper = archive.entries.find((entry: { id: string }) => entry.id === 'el-01');
    keeper.createdAt = '2024-02-29T23:59:59.999Z';
    keeper.updatedAt = '2024-03-01T00:00:00.000Z';
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  await page.getByText('Advanced search tips').click();
  const picker = page.getByRole('group', { name: 'Add a date condition' });
  const search = page.getByLabel('Search All entries');
  await search.fill('Elowen');
  await picker.getByRole('button', { name: 'Add date to search' }).click();
  await expect(picker.getByRole('alert')).toContainText('Choose a valid UTC calendar date');
  await expect(search).toHaveValue('Elowen');
  await picker.getByLabel('UTC date').fill('2024-02-29');
  await picker.getByRole('button', { name: 'Add date to search' }).click();
  await expect(search).toHaveValue('? text:"Elowen" created:>=2024-02-29');
  await expect(picker.getByRole('status')).toContainText('Date condition added');
  await expect(page.locator('.entry-card-main')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Elowen Veyr' })).toBeVisible();
  await picker.getByLabel('Date field').selectOption('updated');
  await picker.getByLabel('Date comparison').selectOption('<=');
  await picker.getByLabel('UTC date').fill('2024-03-01');
  await picker.getByRole('button', { name: 'Add date to search' }).click();
  const query = '? text:"Elowen" created:>=2024-02-29 updated:<=2024-03-01';
  await expect(search).toHaveValue(query);
  await expect(page.locator('.entry-card-main')).toHaveCount(1);

  let views = page.getByRole('region', { name: 'Saved views' });
  await views.getByRole('button', { name: 'Save current view' }).click();
  await views.getByLabel('Name for saved view').fill('Keeper date range');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON backup' }).click();
  const backup = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  expect(backup).toMatchObject({ schemaVersion: 3, savedViews: [{ name: 'Keeper date range', query }] });
  await page.reload();
  views = page.getByRole('region', { name: 'Saved views' });
  await views.getByLabel('Saved view for this page').selectOption({ label: 'Keeper date range' });
  await expect(search).toHaveValue(query);
  await expect(page.locator('.entry-card-main')).toHaveCount(1);
});

test('does not replace an invalid search and remains usable and accessible on narrow screens', async ({
  page,
}) => {
  await openLocalArchive(page, '/#all');
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByText('Advanced search tips').click();
  const picker = page.getByRole('group', { name: 'Add a date condition' });
  const search = page.getByLabel('Search All entries');
  await search.fill('? unknown:value');
  await picker.getByLabel('UTC date').fill('2024-02-29');
  await picker.getByRole('button', { name: 'Add date to search' }).click();
  await expect(picker.getByRole('alert')).toContainText('Fix the current advanced search');
  await expect(search).toHaveValue('? unknown:value');
  await expect(page.locator('.entry-card-main')).toHaveCount(0);
  await search.fill('Elowen');
  await expect(picker.getByRole('alert')).toHaveCount(0);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
