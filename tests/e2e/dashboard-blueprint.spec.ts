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
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
});
