import { openLocalArchive } from './helpers';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const archiveKey = 'mythos-codex.workspace.v1';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page);
  await page.getByRole('button', { name: 'Worlds & Realms', exact: false }).first().click();
});

test('creates, persists, backs up and removes a parent while preventing cycles', async ({ page }) => {
  let panel = page.locator('.location-panel');
  await panel.locator('summary').click();
  await panel
    .getByRole('combobox', { name: 'Location', exact: true })
    .selectOption({ label: 'The Shattered Coast' });
  await panel
    .getByRole('combobox', { name: 'Parent location', exact: true })
    .selectOption({ label: 'The Crownlands of Aether' });
  await panel.getByRole('button', { name: 'Add parent' }).click();
  const coast = panel.locator('.location-tree li').filter({ hasText: 'The Shattered Coast' });
  await expect(coast).toContainText('Level 2 · Parent: The Crownlands of Aether');

  const backupPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON backup' }).click();
  const backup = JSON.parse(await readFile((await (await backupPromise).path())!, 'utf8'));
  expect(backup.relationships).toContainEqual(
    expect.objectContaining({
      sourceId: 'world-02',
      targetId: 'world-01',
      type: 'part of',
    }),
  );
  await page.reload();
  panel = page.locator('.location-panel');
  await panel.locator('summary').click();
  await expect(panel.locator('.location-tree li').filter({ hasText: 'The Shattered Coast' })).toContainText(
    'Level 2 · Parent: The Crownlands of Aether',
  );

  await panel
    .getByRole('combobox', { name: 'Location', exact: true })
    .selectOption({ label: 'The Crownlands of Aether' });
  await panel
    .getByRole('combobox', { name: 'Parent location', exact: true })
    .selectOption({ label: 'The Shattered Coast' });
  await panel.getByRole('button', { name: 'Add parent' }).click();
  await expect(panel.getByRole('alert')).toContainText('would create a cycle');

  // The general relationship dialog enforces the same hierarchy rule.
  await panel.getByRole('button', { name: 'The Crownlands of Aether', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Connect', exact: false }).first().click();
  const connect = page.getByRole('dialog');
  await connect.getByLabel('Relationship', { exact: true }).fill('Part Of');
  await connect.getByLabel('Connected entry').selectOption({ label: 'The Shattered Coast · World' });
  await connect.getByRole('button', { name: 'Add connection' }).click();
  await expect(connect.getByRole('alert')).toContainText('would create a cycle');
  await connect.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();

  await panel
    .getByRole('combobox', { name: 'Location', exact: true })
    .selectOption({ label: 'The Shattered Coast' });
  await panel
    .getByRole('button', { name: 'Remove The Crownlands of Aether as parent of The Shattered Coast' })
    .click();
  await expect(panel.locator('.location-tree li').filter({ hasText: 'The Shattered Coast' })).toContainText(
    'Level 1',
  );
  const stored = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), archiveKey))!);
  expect(
    stored.relationships.some(
      (link: { sourceId: string; targetId: string; type: string }) =>
        link.sourceId === 'world-02' && link.targetId === 'world-01' && link.type === 'part of',
    ),
  ).toBe(false);
  expect(stored.entries.some((entry: { id: string }) => entry.id === 'world-01')).toBe(true);
});

test('retains and explicitly removes a connection to an archived parent', async ({ page }) => {
  const panel = page.locator('.location-panel');
  await panel.locator('summary').click();
  await panel
    .getByRole('combobox', { name: 'Location', exact: true })
    .selectOption({ label: 'The Shattered Coast' });
  await panel
    .getByRole('combobox', { name: 'Parent location', exact: true })
    .selectOption({ label: 'The Crownlands of Aether' });
  await panel.getByRole('button', { name: 'Add parent' }).click();
  await panel.getByRole('button', { name: 'The Crownlands of Aether', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive entry' }).click();
  await expect(panel.getByText('The Crownlands of Aether (archived)', { exact: true })).toBeVisible();
  await expect(panel.locator('.location-tree li').filter({ hasText: 'The Shattered Coast' })).toContainText(
    'Parent: The Crownlands of Aether (archived)',
  );
  await panel
    .getByRole('button', { name: 'Remove The Crownlands of Aether as parent of The Shattered Coast' })
    .click();
  await expect(panel.getByText('The Crownlands of Aether (archived)', { exact: true })).toHaveCount(0);
  const stored = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), archiveKey))!);
  expect(stored.entries.find((entry: { id: string }) => entry.id === 'world-01').archivedAt).toBeTruthy();
});

test('shows imported cyclic and multiple-parent links without deleting them', async ({ page }) => {
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), archiveKey)).not.toBeNull();
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    const template = archive.entries.find((entry: { id: string }) => entry.id === 'world-01');
    archive.entries.push({ ...template, id: 'world-03', title: 'The Watchtower' });
    archive.relationships.push(
      { id: 'p1', sourceId: 'world-01', targetId: 'world-02', type: 'part of' },
      { id: 'p2', sourceId: 'world-02', targetId: 'world-01', type: 'part of' },
      { id: 'p3', sourceId: 'world-02', targetId: 'world-03', type: 'part of' },
    );
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  const panel = page.locator('.location-panel');
  await panel.locator('summary').click();
  await expect(panel.getByRole('status')).toContainText('cycle or have multiple parents');
  await expect(panel.locator('.location-tree li')).toHaveCount(3);
  await panel
    .getByRole('combobox', { name: 'Location', exact: true })
    .selectOption({ label: 'The Shattered Coast' });
  await expect(panel.getByRole('button', { name: /Remove .* as parent of The Shattered Coast/ })).toHaveCount(
    2,
  );
  const stored = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), archiveKey))!);
  expect(
    stored.relationships.filter((link: { id: string }) => ['p1', 'p2', 'p3'].includes(link.id)),
  ).toHaveLength(3);
});

test('the expanded hierarchy is keyboard-accessible and fits a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const panel = page.locator('.location-panel');
  await panel.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('combobox', { name: 'Location', exact: true })).toBeVisible();
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('shows large location hierarchies progressively', async ({ page }) => {
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), archiveKey)).not.toBeNull();
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    const template = archive.entries.find((entry: { id: string }) => entry.id === 'world-01');
    archive.entries.push(
      ...Array.from({ length: 120 }, (_, index) => ({
        ...template,
        id: `large-location-${index}`,
        title: `Location ${String(index).padStart(3, '0')}`,
      })),
    );
    archive.relationships.push(
      ...Array.from({ length: 119 }, (_, index) => ({
        id: `large-parent-${index}`,
        sourceId: `large-location-${index + 1}`,
        targetId: `large-location-${index}`,
        type: 'part of',
      })),
    );
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  const panel = page.locator('.location-panel');
  await panel.locator('summary').click();
  await expect(panel.getByText('Showing 100 of 122')).toBeVisible();
  await expect(panel.locator('.location-tree li')).toHaveCount(100);
  await panel.getByRole('button', { name: 'Show more locations' }).click();
  await expect(panel.locator('.location-tree li')).toHaveCount(122);
  await expect(panel.getByRole('button', { name: 'Show more locations' })).toHaveCount(0);
});
