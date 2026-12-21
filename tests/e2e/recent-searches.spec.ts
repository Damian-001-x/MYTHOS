import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openLocalArchive } from './helpers';

async function openSearch(page: Page) {
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Search your archive' });
  await expect(dialog.getByRole('textbox', { name: 'Search archive' })).toBeFocused();
  return dialog;
}

test('recent searches are memory-only, reusable, and explicitly clearable', async ({ page }) => {
  await openLocalArchive(page);
  const privateTerm = 'ultra-private-query-917';
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes(privateTerm)) requests.push(request.url());
  });
  let search = await openSearch(page);
  await search.getByRole('textbox', { name: 'Search archive' }).fill(privateTerm);
  await expect(search.getByText('No entries found. Try a different name or tag.')).toBeVisible();
  await page.keyboard.press('Escape');
  search = await openSearch(page);
  await expect(search.getByRole('region', { name: 'Recent searches' })).toContainText(privateTerm);
  await search.getByRole('textbox', { name: 'Search archive' }).fill('Elowen');
  await search.getByRole('button', { name: /Elowen Veyr/ }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Elowen Veyr' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  search = await openSearch(page);
  const recent = search.getByRole('region', { name: 'Recent searches' });
  await expect(recent.getByRole('button', { name: 'Elowen', exact: true })).toBeVisible();
  const privateSearch = recent.getByRole('button', { name: privateTerm, exact: true });
  await privateSearch.focus();
  await page.keyboard.press('Enter');
  await expect(search.getByRole('textbox', { name: 'Search archive' })).toBeFocused();
  await expect(search.getByRole('textbox', { name: 'Search archive' })).toHaveValue(privateTerm);
  await page.keyboard.press('Escape');

  const stored = await page.evaluate(() => ({
    local: JSON.stringify(localStorage),
    session: JSON.stringify(sessionStorage),
  }));
  expect(stored.local).not.toContain(privateTerm);
  expect(stored.session).not.toContain(privateTerm);
  expect(requests).toEqual([]);
  search = await openSearch(page);
  await search.getByRole('button', { name: 'Clear recent searches' }).click();
  await expect(search.getByRole('region', { name: 'Recent searches' })).toHaveCount(0);
  await expect(search.getByRole('textbox', { name: 'Search archive' })).toBeFocused();
  await search.getByRole('textbox', { name: 'Search archive' }).fill(privateTerm);
  await page.keyboard.press('Escape');
  await page.reload();
  await page.locator('.app-shell').waitFor({ state: 'visible' });
  search = await openSearch(page);
  await expect(search.getByRole('region', { name: 'Recent searches' })).toHaveCount(0);
});

test('limits and deduplicates history and clears it when the local universe changes', async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept(dialog.type() === 'prompt' ? 'A second universe' : undefined));
  await openLocalArchive(page);
  for (const term of ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'SIXTH']) {
    const search = await openSearch(page);
    await search.getByRole('textbox', { name: 'Search archive' }).fill(term);
    await page.keyboard.press('Escape');
  }
  const search = await openSearch(page);
  const recent = search.getByRole('region', { name: 'Recent searches' });
  await expect(recent.locator('.recent-search-list button')).toHaveCount(5);
  await expect(recent.getByRole('button', { name: 'first', exact: true })).toHaveCount(0);
  await expect(recent.getByRole('button', { name: 'SIXTH', exact: true })).toBeVisible();
  await expect(recent.getByRole('button', { name: 'sixth', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Start an empty universe' }).click();
  await expect(page.getByText('A second universe').first()).toBeVisible();
  const nextSearch = await openSearch(page);
  await expect(nextSearch.getByRole('region', { name: 'Recent searches' })).toHaveCount(0);
});

test('recent searches stay keyboard accessible and contained on a narrow light-palette screen', async ({
  page,
}) => {
  await openLocalArchive(page, '/#settings');
  await page.getByRole('button', { name: /Parchment/ }).click();
  const longTerm = 'long-private-search-'.repeat(25);
  let search = await openSearch(page);
  await search.getByRole('textbox', { name: 'Search archive' }).fill(longTerm);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 320, height: 800 });
  search = await openSearch(page);
  await expect(search.getByRole('button', { name: longTerm })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
});
