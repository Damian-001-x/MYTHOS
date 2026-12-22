import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openLocalArchive } from './helpers';

const archiveKey = 'mythos-codex.workspace.v1';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept(dialog.type() === 'prompt' ? 'Other universe' : undefined));
});

test('saves timeline filters, backs them up, restores them, and explicitly clears the last view', async ({
  page,
}) => {
  await openLocalArchive(page, '/#timeline');
  await page.getByRole('combobox', { name: 'Order', exact: true }).selectOption('Reverse chronological');
  await page.getByRole('combobox', { name: 'Tag', exact: true }).selectOption('Order');
  await page.getByRole('combobox', { name: 'Connected entry' }).selectOption('fac-01');
  await expect(page.locator('.timeline-event')).toHaveCount(1);
  await expect(page.locator('.timeline-event')).toContainText('The Oath of First Light');
  let views = page.getByRole('region', { name: 'Saved timeline views' });
  await views.getByRole('button', { name: 'Save current timeline view' }).click();
  await views.getByLabel('Name for saved timeline view').fill('Founding');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await expect(views.getByText('Using “Founding”.')).toBeVisible();
  await expect
    .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).schemaVersion, archiveKey))
    .toBe(4);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON backup' }).click();
  const backup = await downloadPromise;
  const data = JSON.parse(await readFile((await backup.path())!, 'utf8'));
  expect(data.schemaVersion).toBe(4);
  expect(data.visualViews).toMatchObject([
    { name: 'Founding', kind: 'timeline', tag: 'Order', relatedId: 'fac-01' },
  ]);
  expect(data.entries).toHaveLength(10);

  await page.getByRole('combobox', { name: 'Tag', exact: true }).selectOption('');
  await expect(views.getByText(/Settings differ/)).toBeVisible();
  await views.getByRole('button', { name: 'Restore view' }).click();
  await expect(page.getByRole('combobox', { name: 'Tag', exact: true })).toHaveValue('Order');
  await page.reload();
  views = page.getByRole('region', { name: 'Saved timeline views' });
  await views.getByRole('combobox', { name: 'Saved timeline view' }).selectOption({ label: 'Founding' });
  await expect(page.getByRole('combobox', { name: 'Order', exact: true })).toHaveValue(
    'Reverse chronological',
  );
  await expect(page.getByRole('combobox', { name: 'Connected entry' })).toHaveValue('fac-01');
  await expect(page.locator('.timeline-event')).toHaveCount(1);
  await views.getByRole('button', { name: 'Delete view' }).click();
  await expect
    .poll(() =>
      page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).visualViews?.length, archiveKey),
    )
    .toBe(0);
  const afterDelete = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey);
  expect(afterDelete.schemaVersion).toBe(4);
  expect(afterDelete.visualViews).toEqual([]);
  expect(afterDelete.entries).toHaveLength(10);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Choose a JSON backup').setInputFiles((await backup.path())!);
  await page.getByRole('dialog').getByRole('button', { name: 'Replace and restore' }).click();
  await page.getByRole('button', { name: /^Timeline/ }).click();
  views = page.getByRole('region', { name: 'Saved timeline views' });
  await views.getByRole('combobox', { name: 'Saved timeline view' }).selectOption({ label: 'Founding' });
  await expect(page.getByRole('combobox', { name: 'Tag', exact: true })).toHaveValue('Order');
  await expect(page.locator('.timeline-event')).toHaveCount(1);
});

test('restores graph focus, node choices, filter and camera without silently broadening a missing filter', async ({
  page,
}) => {
  await openLocalArchive(page, '/#relationships');
  const focus = page.getByRole('combobox', { name: 'Focus entry' });
  const type = page.getByRole('combobox', { name: 'Relationship type' });
  const controls = page.getByRole('group', { name: 'Diagram node controls' });
  const camera = page.getByRole('group', { name: 'Graph view controls' });
  await focus.selectOption('art-01');
  await controls.getByRole('button', { name: 'Pin selected entry' }).click();
  await focus.selectOption('el-01');
  await controls.getByRole('button', { name: 'Expand connected entries' }).click();
  await focus.selectOption('world-02');
  await controls.getByRole('button', { name: 'Hide selected entry' }).click();
  await focus.selectOption('el-01');
  await type.selectOption('guardian of');
  await page.getByLabel('Find an entry').fill('Elowen');
  await camera.getByRole('button', { name: 'Zoom in' }).click();
  await camera.getByRole('button', { name: 'Pan graph right' }).click();
  const nodeCounts = await controls.locator('span').last().innerText();
  const viewBox = await page.locator('.relationship-graph').getAttribute('viewBox');
  let views = page.getByRole('region', { name: 'Saved diagram views' });
  await views.getByRole('button', { name: 'Save current diagram view' }).click();
  await views.getByLabel('Name for saved diagram view').fill('Keeper web');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await expect(views.getByText('Using “Keeper web”.')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).visualViews?.length, archiveKey),
    )
    .toBe(1);
  const saved = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)!).visualViews[0],
    archiveKey,
  );
  expect(saved).toMatchObject({
    kind: 'graph',
    query: 'Elowen',
    focusId: 'el-01',
    relationshipType: 'guardian of',
    zoom: 1.25,
  });
  expect(saved.pinnedIds).toContain('art-01');
  expect(saved.hiddenIds).toContain('world-02');

  await page.reload();
  views = page.getByRole('region', { name: 'Saved diagram views' });
  await views.getByRole('combobox', { name: 'Saved diagram view' }).selectOption({ label: 'Keeper web' });
  await expect(page.getByLabel('Find an entry')).toHaveValue('Elowen');
  await expect(type).toHaveValue('guardian of');
  await expect(focus).toHaveValue('el-01');
  await expect(controls.locator('span').last()).toHaveText(nodeCounts);
  await expect(page.locator('.relationship-graph')).toHaveAttribute('viewBox', viewBox!);
  await page.setViewportSize({ width: 320, height: 800 });
  const accessibility = await new AxeBuilder({ page })
    .include('.visual-views')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // If a saved node is later archived, keep the missing relationship filter
  // visibly selected instead of silently broadening it to every relationship.
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    archive.entries.find((entry: { id: string }) => entry.id === 'art-01').archivedAt =
      new Date().toISOString();
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  views = page.getByRole('region', { name: 'Saved diagram views' });
  await views.getByRole('combobox', { name: 'Saved diagram view' }).selectOption({ label: 'Keeper web' });
  await expect(type).toHaveValue('guardian of');
  await expect(type.getByRole('option', { name: 'guardian of (unavailable)' })).toHaveCount(1);
  await expect(
    page.getByRole('status').filter({ hasText: 'Some saved entries are unavailable' }),
  ).toBeVisible();
});

test('retains unavailable timeline filters rather than silently broadening the results', async ({ page }) => {
  await openLocalArchive(page, '/#timeline');
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    archive.schemaVersion = 4;
    archive.visualViews = [
      {
        id: 'missing-filters',
        name: 'Lost history',
        kind: 'timeline',
        direction: 'Chronological',
        era: 'Forgotten era',
        calendar: 'Old calendar',
        tag: 'Vanished tag',
        relatedId: 'missing-entry',
      },
    ];
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  const views = page.getByRole('region', { name: 'Saved timeline views' });
  await views.getByRole('combobox', { name: 'Saved timeline view' }).selectOption({ label: 'Lost history' });
  const era = page.getByRole('combobox', { name: 'Era', exact: true });
  const calendar = page.getByRole('combobox', { name: 'Calendar', exact: true });
  const tag = page.getByRole('combobox', { name: 'Tag', exact: true });
  const connected = page.getByRole('combobox', { name: 'Connected entry' });
  await expect(era.locator('option:checked')).toHaveText('Forgotten era (unavailable)');
  await expect(calendar.locator('option:checked')).toHaveText('Old calendar (unavailable)');
  await expect(tag.locator('option:checked')).toHaveText('Vanished tag (unavailable)');
  await expect(connected.locator('option:checked')).toHaveText('Unavailable saved entry');
  await expect(page.getByText('No events match these filters.')).toBeVisible();
  await expect(page.locator('.timeline-event')).toHaveCount(0);
  await era.selectOption('');
  await calendar.selectOption('');
  await tag.selectOption('');
  await connected.selectOption('');
  await expect(page.locator('.timeline-event')).toHaveCount(2);
});

test('keeps saved visual views isolated when replacing an archive and restores them from its backup', async ({
  page,
}) => {
  await openLocalArchive(page, '/#timeline');
  await page.getByRole('combobox', { name: 'Tag', exact: true }).selectOption('Order');
  let views = page.getByRole('region', { name: 'Saved timeline views' });
  await views.getByRole('button', { name: 'Save current timeline view' }).click();
  await views.getByLabel('Name for saved timeline view').fill('Only in the first archive');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).visualViews?.length, archiveKey),
    )
    .toBe(1);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON backup' }).click();
  const backup = await downloadPromise;
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Start an empty universe' }).click();
  await page.getByRole('button', { name: /^Timeline/ }).click();
  views = page.getByRole('region', { name: 'Saved timeline views' });
  await expect(views.getByRole('combobox', { name: 'Saved timeline view' })).toBeDisabled();
  await expect(views).not.toContainText('Only in the first archive');
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).schemaVersion, archiveKey)).toBe(
    3,
  );
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Choose a JSON backup').setInputFiles((await backup.path())!);
  await page.getByRole('dialog').getByRole('button', { name: 'Replace and restore' }).click();
  await page.getByRole('button', { name: /^Timeline/ }).click();
  views = page.getByRole('region', { name: 'Saved timeline views' });
  await views
    .getByRole('combobox', { name: 'Saved timeline view' })
    .selectOption({ label: 'Only in the first archive' });
  await expect(page.getByRole('combobox', { name: 'Tag', exact: true })).toHaveValue('Order');
});
