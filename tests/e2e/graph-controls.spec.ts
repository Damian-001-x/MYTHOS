import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { openLocalArchive } from './helpers';

const archiveKey = 'mythos-codex.workspace.v1';

async function addExtraEntries(page: Page) {
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    const base = archive.entries.find((entry: { id: string }) => entry.id === 'el-01');
    for (let index = 1; index <= 15; index += 1) {
      archive.entries.push({
        ...base,
        id: `extra-${index}`,
        title: `Extra ${index}`,
        aliases: [],
        fields: [],
        image: '',
        favorite: false,
        revisions: [],
      });
    }
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  await page.locator('.app-shell').waitFor({ state: 'visible' });
}

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page);
  await addExtraEntries(page);
  await page.getByRole('button', { name: 'Relationship Web', exact: true }).click();
});

test('pins and hides diagram nodes without changing archive data or connection exports', async ({ page }) => {
  const before = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey);
  const focus = page.getByRole('combobox', { name: 'Focus entry' });
  const graph = page.locator('.relationship-graph');
  const controls = page.getByRole('group', { name: 'Diagram node controls' });
  const pin = controls.getByRole('button', { name: 'Pin selected entry' });
  await focus.selectOption('extra-15');
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await focus.selectOption('el-01');
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await expect(graph.getByRole('button', { name: 'Focus Extra 15' })).toBeVisible();
  await expect(controls).toContainText('1 of 11 pinned');

  await controls.getByRole('button', { name: 'Hide selected entry' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Elowen Veyr is hidden' })).toBeVisible();
  await expect(graph.getByRole('button', { name: /Focus Elowen Veyr/ })).toHaveCount(0);
  await expect(page.locator('.all-links')).toContainText('Elowen Veyr');
  await expect(controls).toContainText('1 hidden');

  const dataDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export graph data' }).click();
  const data = JSON.parse(await readFile((await (await dataDownload).path())!, 'utf8'));
  expect(data.entries.some((entry: { id: string }) => entry.id === 'el-01')).toBe(true);
  expect(data.relationships.some((link: { sourceId: string }) => link.sourceId === 'el-01')).toBe(true);
  const imageDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export diagram SVG' }).click();
  const svg = await readFile((await (await imageDownload).path())!, 'utf8');
  expect(svg).not.toContain('<title>Elowen Veyr</title>');
  expect(svg).toContain('<title>Extra 15</title>');

  await focus.selectOption('art-01');
  const hiddenNeighbor = page.locator('.inspector-links').getByRole('button', {
    name: /Elowen Veyr.*hidden from diagram/,
  });
  await hiddenNeighbor.click();
  await expect(graph.getByRole('button', { name: /Focus Elowen Veyr/ })).toBeVisible();
  await expect(controls).toContainText('0 hidden');
  await controls.getByRole('button', { name: 'Hide selected entry' }).click();
  await controls.getByRole('button', { name: 'Show hidden entries' }).click();
  await expect(controls).toContainText('0 hidden');
  await expect(controls).toContainText('1 of 11 pinned');
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey)).toEqual(before);

  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await page.getByRole('button', { name: 'Relationship Web', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Diagram node controls' })).toContainText('0 of 11 pinned');
  await expect(page.getByRole('group', { name: 'Diagram node controls' })).toContainText('0 hidden');
});

test('keeps at most eleven pinned neighbors and lets the creator unpin one', async ({ page }) => {
  const focus = page.getByRole('combobox', { name: 'Focus entry' });
  const controls = page.getByRole('group', { name: 'Diagram node controls' });
  const pin = controls.getByRole('button', { name: 'Pin selected entry' });
  for (let index = 1; index <= 11; index += 1) {
    await focus.selectOption(`extra-${index}`);
    await pin.click();
    await expect(pin).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(controls).toContainText('11 of 11 pinned');
  await focus.selectOption('extra-12');
  await expect(pin).toBeDisabled();
  await expect(page.locator('.relationship-graph').getByRole('button')).toHaveCount(12);
  await focus.selectOption('extra-1');
  await expect(pin).toBeEnabled();
  await pin.click();
  await expect(controls).toContainText('10 of 11 pinned');
  await focus.selectOption('extra-12');
  await expect(pin).toBeEnabled();
  await pin.click();
  await expect(controls).toContainText('11 of 11 pinned');
});

test('expands filtered neighbors within the shared limit and keeps them while exploring', async ({
  page,
}) => {
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    for (let index = 2; index <= 15; index += 1) {
      archive.relationships.push({
        id: `extra-link-${index}`,
        sourceId: 'extra-1',
        targetId: `extra-${index}`,
        type: 'extra thread',
      });
    }
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  await page.locator('.app-shell').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Relationship Web', exact: true }).click();
  const before = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey);
  const focus = page.getByRole('combobox', { name: 'Focus entry' });
  const type = page.getByRole('combobox', { name: 'Relationship type' });
  const controls = page.getByRole('group', { name: 'Diagram node controls' });
  const expand = controls.getByRole('button', { name: 'Expand connected entries' });
  const pin = controls.getByRole('button', { name: 'Pin selected entry' });
  const graph = page.locator('.relationship-graph');

  await type.selectOption('extra thread');
  await focus.selectOption('extra-1');
  await expand.click();
  await expect(controls).toContainText('11 expanded');
  await expect(page.getByRole('status').filter({ hasText: '3 more could not fit' })).toBeVisible();
  await expect(graph.getByRole('button')).toHaveCount(12);
  await focus.selectOption('el-01');
  await expect(graph.getByRole('button', { name: 'Focus Extra 12' })).toBeVisible();
  await expect(pin).toBeDisabled();
  await expect(expand).toBeDisabled();

  // An expanded entry can be promoted to a pin without needing another space.
  await focus.selectOption('extra-2');
  await pin.click();
  await expect(controls).toContainText('1 of 11 pinned');
  await expect(controls).toContainText('10 expanded');
  await focus.selectOption('extra-3');
  await controls.getByRole('button', { name: 'Hide selected entry' }).click();
  await expect(controls).toContainText('9 expanded');
  await expect(controls).toContainText('1 hidden');
  await type.selectOption('guardian of');
  await focus.selectOption('el-01');
  await expect(graph.getByRole('button', { name: 'Focus Extra 12' })).toBeVisible();
  await expand.click();
  await expect(controls).toContainText('10 expanded');
  await expect(graph.getByRole('button', { name: /Focus The Astral Compass/ })).toBeVisible();
  await controls.getByRole('button', { name: 'Show hidden entries' }).click();
  await controls.getByRole('button', { name: 'Clear expanded entries' }).click();
  await expect(controls).toContainText('0 expanded');
  await expect(controls).toContainText('1 of 11 pinned');
  await expect(graph.getByRole('button', { name: 'Focus Extra 2' })).toBeVisible();
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey)).toEqual(before);
});

test('restores access to a hidden node if the last visible entry is archived', async ({ page }) => {
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    const keep = new Set(['el-01', 'art-01']);
    archive.entries = archive.entries.filter((entry: { id: string }) => keep.has(entry.id));
    archive.relationships = archive.relationships.filter(
      (link: { sourceId: string; targetId: string }) => keep.has(link.sourceId) && keep.has(link.targetId),
    );
    archive.collections = [];
    archive.savedViews = [];
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  await page.locator('.app-shell').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Relationship Web', exact: true }).click();
  const controls = page.getByRole('group', { name: 'Diagram node controls' });
  await controls.getByRole('button', { name: 'Hide selected entry' }).click();
  await expect(controls).toContainText('1 hidden');
  await page.locator('.graph-inspector').getByRole('button', { name: 'View entry' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive entry' }).click();
  await expect(page.locator('.graph-inspector h2')).toHaveText('Elowen Veyr');
  await expect(controls).toContainText('0 hidden');
  await expect(
    page.locator('.relationship-graph').getByRole('button', { name: 'Focus Elowen Veyr' }),
  ).toBeVisible();
});
