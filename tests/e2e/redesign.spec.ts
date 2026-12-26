import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createSampleWorkspace, type Workspace } from '../../src/lib/archive';
import { APPEARANCE_PRESETS, APPEARANCE_STORAGE_KEY, DEFAULT_APPEARANCE } from '../../src/lib/appearance';
import { openLocalArchive } from './helpers';

const archiveKey = 'mythos-codex.workspace.v1';

async function seedWorkspace(page: Page, workspace: Workspace) {
  await page.addInitScript(
    ({ key, value }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value));
    },
    { key: archiveKey, value: workspace },
  );
}

async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('category portals use active archive data, support keyboard navigation, and follow archive changes', async ({
  page,
}) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page);
  const before = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey);
  const portals = page.getByRole('navigation', { name: 'Browse the codex by category' });
  const routes = [
    { name: /^Browse Worlds & realms/, count: '2 entries', route: 'worlds', title: 'Worlds & Realms' },
    { name: /^Browse Characters/, count: '2 entries', route: 'characters', title: 'Characters' },
    { name: /^Browse Factions/, count: '1 entry', route: 'factions', title: 'Factions & Kingdoms' },
    { name: /^Browse Lore & history/, count: '1 entry', route: 'lore', title: 'Lore & History' },
  ];
  for (const route of routes) {
    const portal = portals.getByRole('button', { name: route.name });
    await expect(portal).toContainText(route.count);
    await portal.focus();
    await expect(portal).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`#${route.route}$`));
    await expect(page.getByRole('heading', { level: 1, name: new RegExp(route.title) })).toBeVisible();
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('button', { name: 'Overview', exact: true })
      .click();
  }
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey)).toEqual(before);

  const characters = portals.getByRole('button', { name: /^Browse Characters/ });
  await expect(characters.locator('img')).toHaveAttribute('src', '/images/character.webp');
  await characters.click();
  await page.locator('.entry-card-main').filter({ hasText: 'Elowen Veyr' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive entry' }).click();
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Overview', exact: true })
    .click();
  await expect(characters).toContainText('1 entry');
  await expect(characters.locator('img')).toHaveAttribute('src', '/images/keeper.webp');
});

test('the lore reading room previews real entries and keeps full-entry, filtering, and saved-view workflows', async ({
  page,
}) => {
  const workspace = createSampleWorkspace();
  const template = workspace.entries.find((entry) => entry.type === 'Lore')!;
  workspace.entries.push({
    ...template,
    id: 'lore-embers',
    title: 'Chronicle of Embers',
    summary: 'A chronicle of a forgotten fire.',
    body: '## Origins\n\nThe fire was remembered by [a keeper](#entry:el-01).\n\n![tracking pixel](https://preview-only.example/pixel.png)',
    image: '',
    tags: ['Fire'],
  });
  await seedWorkspace(page, workspace);
  let imageRequests = 0;
  await page.route('https://preview-only.example/**', async (route) => {
    imageRequests += 1;
    await route.abort();
  });
  await openLocalArchive(page, '/#lore');
  const before = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey);
  const reading = page.getByRole('region', { name: 'Lore reading room' });
  const index = reading.getByRole('navigation', { name: 'Lore entries' });
  await expect(page.getByRole('button', { name: 'Reading view' })).toHaveAttribute('aria-pressed', 'true');
  await expect(index.getByRole('button')).toHaveCount(2);
  const emberPreview = index.getByRole('button', { name: /^Preview Chronicle of Embers/ });
  await emberPreview.focus();
  await page.keyboard.press('Enter');
  await expect(emberPreview).toHaveAttribute('aria-pressed', 'true');
  await expect(reading.getByRole('status')).toHaveText('Previewing Chronicle of Embers.');
  await expect(reading.getByRole('heading', { name: 'Chronicle of Embers' })).toBeVisible();
  await expect(reading.getByRole('heading', { name: 'Origins' })).toBeVisible();
  await expect(reading.getByText('[Image omitted: tracking pixel]')).toBeVisible();
  expect(imageRequests).toBe(0);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey)).toEqual(before);

  await reading.getByRole('button', { name: 'Elowen Veyr' }).click();
  let detail = page.getByRole('dialog');
  await expect(detail.getByRole('heading', { name: 'Elowen Veyr' })).toBeVisible();
  await detail.getByRole('button', { name: 'Close dialog' }).click();
  await reading.getByRole('button', { name: 'Add Chronicle of Embers to favorites' }).click();
  await expect(
    reading.getByRole('button', { name: 'Remove Chronicle of Embers from favorites' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Favorites', exact: true }).click();
  await expect(index.getByRole('button')).toHaveCount(1);
  await page.getByRole('button', { name: 'Favorites', exact: true }).click();

  await page.getByRole('button', { name: 'Grid view' }).click();
  await expect(page.locator('.archive-grid .entry-card-main')).toHaveCount(2);
  await page.getByRole('button', { name: 'List view' }).click();
  await expect(page.locator('.archive-list-row')).toHaveCount(2);
  await page.getByLabel('Search Lore & History').fill('Chronicle');
  const views = page.getByRole('region', { name: 'Saved views' });
  await views.getByRole('button', { name: 'Save current view' }).click();
  await views.getByRole('textbox', { name: 'Name for saved view' }).fill('Ember list');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await page.getByRole('button', { name: 'Reading view' }).click();
  await expect(page.getByRole('note')).toContainText('Saved views keep these filters and the list layout');
  await page.getByLabel('Search Lore & History').fill('Weave');
  await views.getByRole('button', { name: 'Restore view' }).click();
  await expect(page.getByLabel('Search Lore & History')).toHaveValue('Chronicle');
  await expect(page.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.archive-list-row')).toHaveCount(1);

  await page.getByRole('button', { name: 'Reading view' }).click();
  const openFullEntry = reading.getByRole('button', { name: 'Open full entry' });
  await openFullEntry.click();
  detail = page.getByRole('dialog');
  await expect(detail.getByRole('heading', { name: 'Chronicle of Embers' })).toBeVisible();
  await detail.getByRole('tab', { name: /Revision history/ }).click();
  await expect(detail.getByRole('tabpanel', { name: /Revision history/ })).toBeVisible();
  await detail.getByRole('button', { name: 'Close dialog' }).click();
  await expect(openFullEntry).toBeFocused();
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey);
  expect(stored.entries.find((entry: { id: string }) => entry.id === 'lore-embers')).toMatchObject({
    favorite: true,
    body: workspace.entries.find((entry) => entry.id === 'lore-embers')!.body,
  });
});

test('reading view paginates and resets selection when search results change', async ({ page }) => {
  const workspace = createSampleWorkspace();
  const template = workspace.entries.find((entry) => entry.type === 'Lore')!;
  for (let index = 0; index < 27; index += 1) {
    workspace.entries.push({
      ...template,
      id: `lore-bulk-${index}`,
      title: `Lore record ${String(index).padStart(2, '0')}`,
      image: '',
    });
  }
  await seedWorkspace(page, workspace);
  await openLocalArchive(page, '/#lore');
  const index = page.getByRole('navigation', { name: 'Lore entries' });
  const reader = page.getByRole('region', { name: 'Lore reading room' });
  await expect(index.getByRole('button')).toHaveCount(24);
  await expect(page.locator('.pagination')).toContainText('Page 1 of 2 · 28 entries');
  await index.getByRole('button', { name: /^Preview Lore record 00/ }).click();
  await expect(reader.getByRole('heading', { name: 'Lore record 00' })).toBeVisible();
  await page.locator('.pagination').getByRole('button', { name: 'Next' }).click();
  await expect(index.getByRole('button')).toHaveCount(4);
  await expect(page.locator('.pagination')).toContainText('Page 2 of 2 · 28 entries');
  await expect(reader.getByRole('heading', { name: 'Lore record 00' })).toHaveCount(0);
  await page.getByLabel('Search Lore & History').fill('Lore record 00');
  await expect(index.getByRole('button')).toHaveCount(1);
  await expect(reader.getByRole('heading', { name: 'Lore record 00' })).toBeVisible();
  await expect(page.locator('.pagination')).toHaveCount(0);
  await page.getByLabel('Search Lore & History').fill('nothing-matches-this');
  await expect(page.getByText('No entries found')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(index.getByRole('button')).toHaveCount(24);
});

test('the redesign respects a light palette, typography, artwork and reduced-motion preferences at desktop and mobile sizes', async ({
  page,
}) => {
  const appearance = {
    ...DEFAULT_APPEARANCE,
    colors: APPEARANCE_PRESETS.find((preset) => preset.id === 'parchment')!.colors,
    typeface: 'modern',
    corners: 'rounded',
    artwork: 'none',
    glow: false,
    motion: 'off',
  };
  await page.addInitScript(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), {
    key: APPEARANCE_STORAGE_KEY,
    value: appearance,
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.locator('.landing-portrait-image')).toHaveCSS('background-image', /none/);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Continue with a local archive' }).click();
  await expect(page.locator('.hero-image')).toHaveCSS('background-image', 'none');
  await expect(page.locator('.hero-content > p:not(.hero-kicker)')).toHaveCSS('color', 'rgb(241, 232, 219)');
  await expect(page.locator('.codex-portal-copy small').first()).toHaveCSS('color', 'rgb(236, 225, 210)');
  await expect(page.locator('.codex-portal-copy strong').first()).toHaveCSS('font-family', /DM Sans/);
  const portal = page.getByRole('button', { name: /^Browse Lore & history/ });
  await portal.hover();
  await expect(portal.locator('img')).toHaveCSS('transform', 'none');
  await expectAccessible(page);
  await page.setViewportSize({ width: 320, height: 800 });
  await expectNoHorizontalOverflow(page);
  await portal.click();
  await expect(page.getByRole('button', { name: 'Reading view' })).toHaveAttribute('aria-pressed', 'true');
  for (const label of ['Filter by tag', 'Filter by canon status', 'Sort entries']) {
    expect((await page.getByLabel(label).boundingBox())!.width).toBeGreaterThan(200);
  }
  await expectNoHorizontalOverflow(page);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Open full entry' }).click();
  const detail = page.getByRole('dialog');
  await expect(detail).toBeVisible();
  expect(await detail.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect((await detail.boundingBox())!.width).toBe(320);
  await expectAccessible(page);
});

test('long user content remains readable and controls remain inside the responsive layout', async ({
  page,
}) => {
  const workspace = createSampleWorkspace();
  workspace.universe.name = 'A'.repeat(120);
  workspace.universe.description = 'W'.repeat(500);
  const lore = workspace.entries.find((entry) => entry.type === 'Lore')!;
  lore.title = 'L'.repeat(120);
  lore.summary = 'S'.repeat(500);
  lore.body = 'B'.repeat(1000);
  await seedWorkspace(page, workspace);
  await openLocalArchive(page);
  for (const width of [320, 761, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalOverflow(page);
    expect(
      await page.locator('.codex-stage .hero-content').evaluate((content) => {
        const banner = content.closest('.hero-banner')!.getBoundingClientRect();
        const button = content.querySelector('button')!.getBoundingClientRect();
        const description = content.querySelector('p:not(.hero-kicker)')!;
        return (
          button.bottom <= banner.bottom + 1 &&
          button.left >= banner.left &&
          description.scrollWidth <= description.clientWidth
        );
      }),
    ).toBe(true);
  }
  await page.getByRole('button', { name: /^Browse Lore & history/ }).click();
  for (const width of [320, 761, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalOverflow(page);
    expect(
      await page.locator('.reading-room').evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
  }
});
