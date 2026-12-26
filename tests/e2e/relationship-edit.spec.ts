import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openLocalArchive } from './helpers';

const archiveKey = 'mythos-codex.workspace.v1';
const readArchive = (page: Page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey);

async function openElowen(page: Page) {
  await page.getByRole('button', { name: 'Characters', exact: false }).first().click();
  await page.locator('.entry-card-main').filter({ hasText: 'Elowen Veyr' }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Elowen Veyr' })).toBeVisible();
}

async function editCompassConnection(page: Page) {
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Edit outgoing guardian of connection with The Astral Compass' })
    .click();
  const editor = page.getByRole('dialog', { name: 'Edit connection' });
  await expect(editor.getByLabel('Relationship')).toHaveValue('guardian of');
  return editor;
}

test('retargets and reverses a connection while preserving its identity, entries and backup', async ({
  page,
}) => {
  let accept = true;
  page.on('dialog', (dialog) => (accept ? dialog.accept() : dialog.dismiss()));
  await openLocalArchive(page);
  const before = await readArchive(page);
  await openElowen(page);
  const editor = await editCompassConnection(page);
  await editor.getByLabel('Relationship').fill('  watches over  ');
  await editor.getByRole('combobox', { name: 'Connected entry', exact: true }).selectOption('world-01');
  await editor.getByLabel('Direction').selectOption('incoming');
  accept = false;
  await editor.getByRole('button', { name: 'Save connection' }).click();
  await expect(editor.getByRole('alert')).toContainText('Update canceled');
  expect(await readArchive(page)).toEqual(before);
  accept = true;
  await editor.getByRole('button', { name: 'Save connection' }).click();
  const detail = page.getByRole('dialog', { name: 'Elowen Veyr' });
  await expect(detail.getByText('watches over · incoming')).toBeVisible();
  await expect
    .poll(async () =>
      (await readArchive(page)).relationships.find((link: { id: string }) => link.id === 'rel-01'),
    )
    .toEqual({ id: 'rel-01', sourceId: 'world-01', targetId: 'el-01', type: 'watches over' });
  const after = await readArchive(page);
  expect(after.entries).toEqual(before.entries);
  expect(after.relationships.slice(1)).toEqual(before.relationships.slice(1));
  await detail.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Worlds & Realms', exact: false }).first().click();
  await page.locator('.entry-card-main').filter({ hasText: 'The Crownlands of Aether' }).click();
  await expect(page.getByRole('dialog').getByText('watches over', { exact: true })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON backup' }).click();
  const backup = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  expect(backup.relationships.find((link: { id: string }) => link.id === 'rel-01')).toEqual(
    after.relationships[0],
  );
  await page.reload();
  expect((await readArchive(page)).relationships[0]).toEqual(after.relationships[0]);
});

test('retargets the source of an incoming connection from its target entry', async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page);
  await page.getByRole('button', { name: 'Artifacts', exact: false }).first().click();
  await page.locator('.entry-card-main').filter({ hasText: 'The Astral Compass' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Edit incoming guardian of connection with Elowen Veyr' })
    .click();
  const editor = page.getByRole('dialog', { name: 'Edit connection' });
  await expect(editor.getByLabel('Direction')).toHaveValue('incoming');
  await editor.getByLabel('Relationship').fill('charted');
  await editor.getByRole('combobox', { name: 'Connected entry', exact: true }).selectOption('world-01');
  await editor.getByRole('button', { name: 'Save connection' }).click();
  await expect(
    page.getByRole('dialog', { name: 'The Astral Compass' }).getByText('charted · incoming'),
  ).toBeVisible();
  await expect
    .poll(async () =>
      (await readArchive(page)).relationships.find((link: { id: string }) => link.id === 'rel-01'),
    )
    .toEqual({ id: 'rel-01', sourceId: 'world-01', targetId: 'art-01', type: 'charted' });
});

test('rejects duplicates and protects unsaved changes on cancel', async ({ page }) => {
  let accept = false;
  page.on('dialog', (dialog) => (accept ? dialog.accept() : dialog.dismiss()));
  await openLocalArchive(page);
  const before = await readArchive(page);
  await openElowen(page);
  const editor = await editCompassConnection(page);
  await editor.getByRole('combobox', { name: 'Connected entry', exact: true }).selectOption('fac-01');
  await editor.getByLabel('Relationship').fill(' MEMBER OF ');
  await editor.getByRole('button', { name: 'Save connection' }).click();
  await expect(editor.getByRole('alert')).toContainText('already have this directional connection');
  expect(await readArchive(page)).toEqual(before);
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toBeVisible();
  accept = true;
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog', { name: 'Elowen Veyr' })).toBeVisible();
  expect(await readArchive(page)).toEqual(before);
});

test('can retarget an archived endpoint without restoring or deleting the archived entry', async ({
  page,
}) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page);
  await page.getByRole('button', { name: 'Artifacts', exact: false }).first().click();
  await page.locator('.entry-card-main').filter({ hasText: 'The Astral Compass' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive entry' }).click();
  await openElowen(page);
  const editor = await editCompassConnection(page);
  await expect(editor.getByRole('note')).toContainText('original connected entry is archived');
  await editor.getByLabel('Direction').selectOption('incoming');
  await editor.getByRole('button', { name: 'Save connection' }).click();
  await expect(editor.getByRole('alert')).toContainText('Restore an archived entry');
  await editor.getByLabel('Direction').selectOption('outgoing');
  await editor.getByRole('combobox', { name: 'Connected entry', exact: true }).selectOption('world-01');
  await editor.getByRole('button', { name: 'Save connection' }).click();
  await expect(
    page.getByRole('dialog', { name: 'Elowen Veyr' }).getByText('guardian of', { exact: true }),
  ).toBeVisible();
  const archive = await readArchive(page);
  expect(archive.entries.find((entry: { id: string }) => entry.id === 'art-01').archivedAt).toBeTruthy();
  expect(archive.relationships.find((link: { id: string }) => link.id === 'rel-01')).toMatchObject({
    sourceId: 'el-01',
    targetId: 'world-01',
    type: 'guardian of',
  });
});

test('rejects new location cycles without changing existing parent links', async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page);
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    const template = archive.entries.find((entry: { id: string }) => entry.id === 'world-01');
    archive.entries.push({ ...template, id: 'world-03', title: 'The Watchtower' });
    archive.relationships.push(
      { id: 'parent', sourceId: 'world-02', targetId: 'world-01', type: 'part of' },
      { id: 'descendant', sourceId: 'world-03', targetId: 'world-02', type: 'part of' },
    );
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  await page.locator('.app-shell').waitFor({ state: 'visible' });
  const before = await readArchive(page);
  await page.getByRole('button', { name: 'Worlds & Realms', exact: false }).first().click();
  await page.locator('.entry-card-main').filter({ hasText: 'The Shattered Coast' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Edit outgoing part of connection with The Crownlands of Aether' })
    .click();
  const editor = page.getByRole('dialog', { name: 'Edit connection' });
  await editor.getByRole('combobox', { name: 'Connected entry', exact: true }).selectOption('world-03');
  await editor.getByRole('button', { name: 'Save connection' }).click();
  await expect(editor.getByRole('alert')).toContainText('would create a cycle');
  expect(await readArchive(page)).toEqual(before);
  await editor.getByLabel('Relationship').fill('near');
  await editor.getByRole('button', { name: 'Save connection' }).click();
  const after = await readArchive(page);
  expect(after.relationships.find((link: { id: string }) => link.id === 'parent')).toMatchObject({
    sourceId: 'world-02',
    targetId: 'world-03',
    type: 'near',
  });
  expect(after.relationships.find((link: { id: string }) => link.id === 'descendant')).toEqual(
    before.relationships.find((link: { id: string }) => link.id === 'descendant'),
  );
});

test('the connection editor fits a narrow light screen and supports keyboard navigation', async ({
  page,
}) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByRole('button', { name: /Parchment/ }).click();
  await page.evaluate(() => {
    window.location.hash = 'overview';
  });
  await openElowen(page);
  await page.setViewportSize({ width: 320, height: 800 });
  const button = page.getByRole('dialog').getByRole('button', {
    name: 'Edit outgoing guardian of connection with The Astral Compass',
  });
  await button.focus();
  await page.keyboard.press('Enter');
  const editor = page.getByRole('dialog', { name: 'Edit connection' });
  await expect(editor.getByLabel('Relationship')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(editor.getByRole('combobox', { name: 'Connected entry', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(editor.getByLabel('Direction')).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await editor.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
});
