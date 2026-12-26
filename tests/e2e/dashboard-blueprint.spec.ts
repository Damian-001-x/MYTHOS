import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openLocalArchive } from './helpers';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept(dialog.type() === 'prompt' ? 'A new world' : undefined));
  await openLocalArchive(page);
});

test('surfaces favorites, saved drafts, and recently created entries without changing their data', async ({
  page,
}) => {
  const favorites = page.getByRole('region', { name: 'Favorite entries' });
  const drafts = page.getByRole('region', { name: 'Draft entries' });
  const created = page.getByRole('region', { name: 'Recently created' });
  await expect(favorites.getByRole('button', { name: /Elowen Veyr/ })).toBeVisible();
  await expect(drafts.getByRole('button', { name: /Kael Ashborne/ })).toBeVisible();
  await expect(created.getByRole('button').first()).toBeVisible();

  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Entry name/).fill('The unfinished atlas');
  await dialog.getByRole('button', { name: 'Create entry' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'The unfinished atlas' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Add to favorites' }).click();
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await expect(favorites.getByRole('button', { name: /The unfinished atlas/ })).toBeVisible();
  await expect(drafts.getByRole('button', { name: /The unfinished atlas/ })).toBeVisible();
  await expect(created.getByRole('button', { name: /The unfinished atlas/ })).toBeVisible();

  await favorites.getByRole('button', { name: /The unfinished atlas/ }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Archive entry' }).click();
  await expect(favorites.getByRole('button', { name: /The unfinished atlas/ })).toHaveCount(0);
  await expect(drafts.getByRole('button', { name: /The unfinished atlas/ })).toHaveCount(0);
  await expect(created.getByRole('button', { name: /The unfinished atlas/ })).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const workspace = JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!);
        const entry = workspace.entries.find(
          (item: { title: string }) => item.title === 'The unfinished atlas',
        );
        return Boolean(entry?.archivedAt && entry.favorite && entry.status === 'Draft');
      }),
    )
    .toBe(true);
});

test('shows clear empty states and remains accessible on a narrow light-palette screen', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: /Parchment/ }).click();
  await page.getByRole('button', { name: 'Start an empty universe' }).click();
  await expect(page.getByRole('region', { name: 'Favorite entries' })).toContainText(
    'Favorite an entry to keep it close at hand.',
  );
  await expect(page.getByRole('region', { name: 'Draft entries' })).toContainText(
    'Saved entries marked Draft will appear here.',
  );
  await expect(page.getByRole('region', { name: 'Recently created' })).toContainText(
    'New entries will appear here.',
  );
  await expect(page.getByRole('region', { name: 'Featured collections' })).toContainText(
    'Create a collection to feature it here.',
  );
  await expect(page.getByRole('region', { name: 'Review suggestions' })).toContainText(
    'No provisional or disputed entries or events without a timeline order.',
  );
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
});

test('features the first three ordered collections and opens a selected collection directly', async ({
  page,
}) => {
  const featured = page.getByRole('region', { name: 'Featured collections' });
  await expect(featured.getByRole('button', { name: /The Founding Legends/ })).toContainText(
    '3 active entries',
  );
  await featured.getByRole('button', { name: /The Founding Legends/ }).click();
  await expect(page.getByRole('heading', { name: /The Founding Legends/ })).toBeVisible();
  await expect(page.locator('.entry-card-main')).toHaveCount(3);
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await featured.getByRole('button', { name: 'View all collections' }).click();
  await expect(page.locator('.collection-card')).toHaveCount(3);
  await page.getByRole('button', { name: 'New collection' }).click();
  const editor = page.getByRole('dialog', { name: 'Create a collection' });
  await editor.getByLabel('Collection name').fill('Uncharted stories');
  await editor.getByRole('button', { name: 'Save collection' }).click();
  const beforeReorder = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!),
  );
  const arrangement = page.locator('.collection-list-order');
  await arrangement.locator('summary').click();
  await arrangement.getByLabel('Collection order').selectOption({ label: '4. Uncharted stories' });
  await arrangement.getByRole('button', { name: 'Move collection earlier' }).click();
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await expect(featured.getByRole('button', { name: /Uncharted stories/ })).toContainText('0 active entries');
  await expect(featured.getByRole('button', { name: /Places of Power/ })).toHaveCount(0);
  const afterReorder = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!),
  );
  expect(afterReorder.entries).toEqual(beforeReorder.entries);
  expect(afterReorder.relationships).toEqual(beforeReorder.relationships);
  for (const collection of beforeReorder.collections)
    expect(afterReorder.collections.find((item: { id: string }) => item.id === collection.id)).toEqual(
      collection,
    );
  await featured.getByRole('button', { name: /Uncharted stories/ }).click();
  await expect(page.getByRole('heading', { name: /Uncharted stories/ })).toBeVisible();
  await expect(page.getByText('An empty collection')).toBeVisible();
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await featured.getByRole('button', { name: 'View all collections' }).click();
  await expect(page.locator('.collection-card')).toHaveCount(4);
  await page.reload();
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await expect(featured.getByRole('button', { name: /Uncharted stories/ })).toBeVisible();
});

test('featured collection counts exclude archived entries and refresh after restore', async ({ page }) => {
  const featured = page.getByRole('region', { name: 'Featured collections' });
  const first = featured.getByRole('button', { name: /The Founding Legends/ });
  await expect(first).toContainText('3 active entries');
  const beforeCover = await first.locator('img').getAttribute('src');
  await page
    .getByRole('region', { name: 'Favorite entries' })
    .getByRole('button', { name: /Elowen Veyr/ })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive entry' }).click();
  await expect(first).toContainText('2 active entries');
  await expect(first.locator('img')).not.toHaveAttribute('src', beforeCover!);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page
    .locator('.archived-list > div')
    .filter({ hasText: 'Elowen Veyr' })
    .getByRole('button', { name: 'Restore' })
    .click();
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await expect(first).toContainText('3 active entries');
  await expect(first.locator('img')).toHaveAttribute('src', beforeCover!);
});

test('featured collections are keyboard accessible on a narrow light-palette screen', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: /Parchment/ }).click();
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 800 });
  const featured = page.getByRole('region', { name: 'Featured collections' });
  const first = featured.getByRole('button', { name: /The Founding Legends/ });
  await first.focus();
  await expect(first).toBeFocused();
  const results = await new AxeBuilder({ page })
    .include('section[aria-labelledby="overview-collections"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: /The Founding Legends/ })).toBeFocused();
  await page.getByRole('button', { name: 'All collections' }).click();
  await expect(page.getByRole('heading', { name: /^Collections/ })).toBeFocused();
});

test('suggests optional review for provisional or disputed entries and unordered events', async ({
  page,
}) => {
  let review = page.getByRole('region', { name: 'Review suggestions' });
  await expect(review.getByRole('button', { name: /The Shattered Coast/ })).toContainText('Provisional');
  await expect(review.getByRole('button', { name: /Starbinding/ })).toContainText('Provisional');
  await expect(review).toContainText('These are prompts, not errors or canon changes.');
  await page.evaluate(() => {
    const key = 'mythos-codex.workspace.v1';
    const archive = JSON.parse(localStorage.getItem(key)!);
    const event = archive.entries.find((entry: { id: string }) => entry.id === 'event-02');
    event.status = 'Disputed';
    event.eventOrder = null;
    event.updatedAt = '9998-01-01T00:00:00.000Z';
    localStorage.setItem(key, JSON.stringify(archive));
  });
  await page.reload();
  review = page.getByRole('region', { name: 'Review suggestions' });
  const event = review.getByRole('button', { name: /The Oath of First Light/ });
  await expect(event).toContainText('Disputed · No timeline order');
  await expect(review.locator('.dashboard-list-count')).toContainText('3');
  await event.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive entry' }).click();
  await expect(review.getByRole('button', { name: /The Oath of First Light/ })).toHaveCount(0);
  await expect(review.locator('.dashboard-list-count')).toContainText('2');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page
    .locator('.archived-list > div')
    .filter({ hasText: 'The Oath of First Light' })
    .getByRole('button', { name: 'Restore' })
    .click();
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await expect(review.getByRole('button', { name: /The Oath of First Light/ })).toBeVisible();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!));
  expect(stored.entries.find((entry: { id: string }) => entry.id === 'event-02')).toMatchObject({
    status: 'Disputed',
    eventOrder: null,
  });
});
