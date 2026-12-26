import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openLocalArchive } from './helpers';

const key = 'mythos-codex.workspace.v1';
const archive = (page: Page) =>
  page.evaluate((storageKey) => JSON.parse(localStorage.getItem(storageKey)!), key);

async function openCollectionEditor(page: Page) {
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await page.getByRole('button', { name: 'Edit The Founding Legends' }).click();
  return page.getByRole('dialog', { name: 'Edit collection' });
}

async function optionIds(dialog: ReturnType<Page['getByRole']>) {
  return dialog
    .getByLabel('Collection entry order')
    .locator('option')
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
}

test('reorders collection members without modifying entries, and preserves the order in backups', async ({
  page,
}) => {
  await openLocalArchive(page);
  const before = await archive(page);
  const editor = await openCollectionEditor(page);
  const list = editor.getByLabel('Collection entry order');
  expect(await optionIds(editor)).toEqual(['el-01', 'art-01', 'event-01']);
  await list.selectOption('event-01');
  await editor.getByRole('button', { name: 'Move earlier' }).click();
  await expect(editor.getByRole('status')).toHaveText('The Sundering of the Veil moved to position 2 of 3.');
  await editor.getByRole('button', { name: 'Move earlier' }).click();
  await expect(editor.getByRole('status')).toHaveText('The Sundering of the Veil moved to position 1 of 3.');
  await expect(editor.getByRole('button', { name: 'Move earlier' })).toBeDisabled();
  await expect(editor.getByRole('button', { name: 'Move later' })).toBeFocused();
  expect(await optionIds(editor)).toEqual(['event-01', 'el-01', 'art-01']);
  expect(await archive(page)).toEqual(before);
  await editor.getByRole('button', { name: 'Save collection' }).click();
  await expect
    .poll(async () => (await archive(page)).collections[0].entryIds)
    .toEqual(['event-01', 'el-01', 'art-01']);
  const after = await archive(page);
  expect(after.entries).toEqual(before.entries);
  expect(after.relationships).toEqual(before.relationships);
  expect(after.collections.slice(1)).toEqual(before.collections.slice(1));
  await expect(
    page
      .locator('.collection-card')
      .filter({ hasText: 'The Founding Legends' })
      .locator('.collection-art img'),
  ).toHaveAttribute('src', '/images/realm-hero.webp');
  await page
    .getByRole('button', { name: /The Founding Legends/ })
    .first()
    .click();
  const members = page.locator('.entry-card-main');
  await expect(members).toHaveCount(3);
  await expect(members.nth(0)).toContainText('The Sundering of the Veil');
  await expect(members.nth(1)).toContainText('Elowen Veyr');
  await expect(members.nth(2)).toContainText('The Astral Compass');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON backup' }).first().click();
  const backup = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  expect(backup.collections[0].entryIds).toEqual(['event-01', 'el-01', 'art-01']);
  await page.reload();
  expect((await archive(page)).collections[0].entryIds).toEqual(['event-01', 'el-01', 'art-01']);
});

test('preserves order when removing and re-adding selected members', async ({ page }) => {
  await openLocalArchive(page);
  const editor = await openCollectionEditor(page);
  await editor.getByLabel('Collection entry order').selectOption('event-01');
  await editor.getByRole('button', { name: 'Move earlier' }).click();
  await editor.getByRole('button', { name: 'Move earlier' }).click();
  await editor.getByLabel(/Elowen Veyr/).uncheck();
  expect(await optionIds(editor)).toEqual(['event-01', 'art-01']);
  await editor.getByLabel(/Elowen Veyr/).check();
  expect(await optionIds(editor)).toEqual(['event-01', 'art-01', 'el-01']);
  await editor.getByRole('button', { name: 'Save collection' }).click();
  await expect
    .poll(async () => (await archive(page)).collections[0].entryIds)
    .toEqual(['event-01', 'art-01', 'el-01']);
});

test('keeps archived members in their chosen position until restored', async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page);
  await page.getByRole('button', { name: 'Artifacts', exact: false }).first().click();
  await page.locator('.entry-card-main').filter({ hasText: 'The Astral Compass' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive entry' }).click();
  const editor = await openCollectionEditor(page);
  const list = editor.getByLabel('Collection entry order');
  await expect(list.locator('option[value="art-01"]')).toContainText('Archived');
  await list.selectOption('art-01');
  await editor.getByRole('button', { name: 'Move earlier' }).click();
  await editor.getByRole('button', { name: 'Save collection' }).click();
  await expect
    .poll(async () => (await archive(page)).collections[0].entryIds)
    .toEqual(['art-01', 'el-01', 'event-01']);
  await page
    .getByRole('button', { name: /The Founding Legends/ })
    .first()
    .click();
  await expect(page.locator('.entry-card-main')).toHaveCount(2);
  await expect(page.locator('.entry-card-main').nth(0)).toContainText('Elowen Veyr');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const archivedRow = page.locator('.archived-list > div').filter({ hasText: 'The Astral Compass' });
  await archivedRow.getByRole('button', { name: 'Restore' }).click();
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await page
    .getByRole('button', { name: /The Founding Legends/ })
    .first()
    .click();
  await expect(page.locator('.entry-card-main')).toHaveCount(3);
  await expect(page.locator('.entry-card-main').nth(0)).toContainText('The Astral Compass');
  expect((await archive(page)).collections[0].entryIds).toEqual(['art-01', 'el-01', 'event-01']);
});

test('warns before discarding a reordered collection and supports ordering new collections', async ({
  page,
}) => {
  let accept = false;
  page.on('dialog', (dialog) => (accept ? dialog.accept() : dialog.dismiss()));
  await openLocalArchive(page);
  const before = await archive(page);
  let editor = await openCollectionEditor(page);
  await editor.getByLabel('Collection entry order').selectOption('event-01');
  await editor.getByRole('button', { name: 'Move earlier' }).click();
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toBeVisible();
  expect(await optionIds(editor)).toEqual(['el-01', 'event-01', 'art-01']);
  expect(await archive(page)).toEqual(before);
  accept = true;
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toHaveCount(0);
  expect(await archive(page)).toEqual(before);
  await page.getByRole('button', { name: 'New collection' }).click();
  editor = page.getByRole('dialog', { name: 'Create a collection' });
  await editor.getByLabel('Collection name').fill('Ordered stories');
  await editor.getByLabel(/Elowen Veyr/).check();
  await editor.getByLabel(/The Astral Compass/).check();
  await editor.getByLabel('Collection entry order').selectOption('art-01');
  await editor.getByRole('button', { name: 'Move earlier' }).click();
  await editor.getByRole('button', { name: 'Save collection' }).click();
  await expect
    .poll(
      async () =>
        (await archive(page)).collections.find((item: { name: string }) => item.name === 'Ordered stories')
          ?.entryIds,
    )
    .toEqual(['art-01', 'el-01']);
});

test('supports keyboard reordering on a narrow light-palette screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openLocalArchive(page, '/#settings');
  await page.evaluate((storageKey) => {
    const data = JSON.parse(localStorage.getItem(storageKey)!);
    data.entries.find((entry: { id: string }) => entry.id === 'event-01').title = 'W'.repeat(120);
    localStorage.setItem(storageKey, JSON.stringify(data));
  }, key);
  await page.reload();
  await page.getByRole('button', { name: /Parchment/ }).click();
  await page.evaluate(() => {
    window.location.hash = 'collections';
  });
  await page.getByRole('button', { name: 'Edit The Founding Legends' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit collection' });
  const list = editor.getByLabel('Collection entry order');
  await list.focus();
  await page.keyboard.press('End');
  await expect(list).toHaveValue('event-01');
  await page.keyboard.press('Tab');
  const earlier = editor.getByRole('button', { name: 'Move earlier' });
  await expect(earlier).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(editor.getByRole('button', { name: 'Move later' })).toBeFocused();
  expect(await optionIds(editor)).toEqual(['event-01', 'el-01', 'art-01']);
  expect(await editor.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const results = await new AxeBuilder({ page })
    .include('dialog[open]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
});

test('arranges collection cards without changing entries or members and keeps the order in backups', async ({
  page,
}) => {
  await openLocalArchive(page);
  const before = await archive(page);
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  const arrangement = page.locator('.collection-list-order');
  await arrangement.locator('summary').click();
  const list = arrangement.getByLabel('Collection order');
  await list.selectOption('col-03');
  await arrangement.getByRole('button', { name: 'Move collection earlier' }).click();
  await arrangement.getByRole('button', { name: 'Move collection earlier' }).click();
  await expect(arrangement.getByRole('status')).toHaveText('Places of Power moved to position 1 of 3.');
  await expect(arrangement.getByRole('button', { name: 'Move collection earlier' })).toBeDisabled();
  await expect(arrangement.getByRole('button', { name: 'Move collection later' })).toBeFocused();
  await expect
    .poll(async () => (await archive(page)).collections.map((item: { id: string }) => item.id))
    .toEqual(['col-03', 'col-01', 'col-02']);
  const after = await archive(page);
  expect(after.schemaVersion).toBe(before.schemaVersion);
  expect(after.entries).toEqual(before.entries);
  expect(after.relationships).toEqual(before.relationships);
  for (const item of before.collections)
    expect(after.collections.find((next: { id: string }) => next.id === item.id)).toEqual(item);
  await expect(page.locator('.collection-card').first()).toContainText('Places of Power');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON backup' }).click();
  const backup = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  expect(backup.collections.map((item: { id: string }) => item.id)).toEqual(['col-03', 'col-01', 'col-02']);
  await page.reload();
  expect((await archive(page)).collections.map((item: { id: string }) => item.id)).toEqual([
    'col-03',
    'col-01',
    'col-02',
  ]);
  await expect(page.locator('.collection-card').first()).toContainText('Places of Power');
});

test('collection-card ordering is keyboard accessible on a narrow light-palette screen', async ({ page }) => {
  await openLocalArchive(page, '/#settings');
  await page.getByRole('button', { name: /Parchment/ }).click();
  await page.setViewportSize({ width: 320, height: 800 });
  await page.evaluate(() => {
    window.location.hash = 'collections';
  });
  const arrangement = page.locator('.collection-list-order');
  await arrangement.locator('summary').focus();
  await page.keyboard.press('Enter');
  const list = arrangement.getByLabel('Collection order');
  await list.focus();
  await page.keyboard.press('End');
  await expect(list).toHaveValue('col-03');
  await page.keyboard.press('Tab');
  await expect(arrangement.getByRole('button', { name: 'Move collection earlier' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(arrangement.getByRole('status')).toHaveText('Places of Power moved to position 2 of 3.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const results = await new AxeBuilder({ page })
    .include('.collection-list-order')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
});
