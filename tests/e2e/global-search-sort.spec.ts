import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openLocalArchive } from './helpers';

const key = 'mythos-codex.workspace.v1';

test('sorts the same global literal matches by relevance, title, creation, or edit date', async ({
  page,
}) => {
  await openLocalArchive(page, '/#settings');
  await page.getByRole('button', { name: /Parchment/ }).click();
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    const items = archive.entries;
    Object.assign(items[0], {
      title: 'Beacon',
      aliases: [],
      tags: [],
      summary: '',
      body: '',
      createdAt: '2024-03-01T00:00:00.000Z',
      updatedAt: '2024-01-01T00:00:00.000Z',
    });
    Object.assign(items[1], {
      title: 'Alpha',
      aliases: ['Beacon'],
      tags: [],
      summary: '',
      body: '',
      createdAt: '2024-04-01T00:00:00.000Z',
      updatedAt: '2024-03-01T00:00:00.000Z',
    });
    Object.assign(items[2], {
      title: 'Beacon Voyager',
      aliases: [],
      tags: [],
      summary: '',
      body: '',
      createdAt: '2024-05-01T00:00:00.000Z',
      updatedAt: '2024-02-01T00:00:00.000Z',
    });
    Object.assign(items[3], {
      title: 'Zenith',
      aliases: [],
      tags: [],
      summary: 'The beacon shines.',
      body: '',
      createdAt: '2024-02-01T00:00:00.000Z',
      updatedAt: '2024-04-01T00:00:00.000Z',
    });
    archive.relationships = [];
    localStorage.setItem(key, JSON.stringify(archive));
  }, key);
  await page.reload();
  await page.locator('.app-shell').waitFor({ state: 'visible' });
  const before = await page.evaluate((key) => localStorage.getItem(key), key);
  await page.keyboard.press('Control+k');
  let dialog = page.getByRole('dialog', { name: 'Search your archive' });
  await dialog.getByRole('textbox', { name: 'Search archive' }).fill('beacon');
  const names = dialog.locator('.search-result strong');
  const sort = dialog.getByLabel('Sort search results');
  await expect(sort).toHaveValue('Recently updated');
  await expect(names).toHaveText(['Zenith', 'Alpha', 'Beacon Voyager', 'Beacon']);
  await sort.selectOption('Relevance');
  await expect(names).toHaveText(['Beacon', 'Alpha', 'Beacon Voyager', 'Zenith']);
  await expect(dialog.getByText(/Title and alias matches rank first/)).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  const results = await new AxeBuilder({ page })
    .include('dialog[open]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await sort.selectOption('Name A–Z');
  await expect(names).toHaveText(['Alpha', 'Beacon', 'Beacon Voyager', 'Zenith']);
  await sort.selectOption('Newest created');
  await expect(names).toHaveText(['Beacon Voyager', 'Alpha', 'Beacon', 'Zenith']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  dialog = page.getByRole('dialog', { name: 'Search your archive' });
  await expect(dialog.getByLabel('Sort search results')).toHaveValue('Recently updated');
  await expect(dialog.getByRole('region', { name: 'Recent searches' })).toContainText('beacon');
  await page.keyboard.press('Escape');
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toEqual(before);
});
