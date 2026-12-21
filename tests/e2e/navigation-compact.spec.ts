import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openLocalArchive } from './helpers';

const archiveKey = 'mythos-codex.workspace.v1';
const preferenceKey = 'mythos-codex.navigation-compact.v1';

async function assertAccessible(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
}

test('the desktop icon rail is keyboard accessible, persistent, and independent of archive data', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await openLocalArchive(page);
  const before = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey);
  const toggle = page.getByRole('button', { name: 'Collapse navigation' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Expand navigation' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Expand navigation' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect(page.locator('#archive-navigation')).toHaveCSS('width', '72px');
  expect(await page.evaluate((key) => localStorage.getItem(key), preferenceKey)).toBe('compact');
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(navigation.getByRole('button', { name: 'Overview', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(navigation.getByRole('button', { name: /Characters/ })).toBeVisible();
  await expect(page.locator('.universe-switcher')).toHaveAccessibleName(/The Aetherian Chronicles/);
  await assertAccessible(page);
  await navigation.getByRole('button', { name: /Characters/ }).click();
  await expect(page.getByRole('heading', { name: /Characters/ })).toBeVisible();
  await expect(navigation.getByRole('button', { name: /Characters/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey)).toEqual(before);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Expand navigation' })).toBeVisible();
  await expect(page.locator('#archive-navigation')).toHaveCSS('width', '72px');
  await page.setViewportSize({ width: 761, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Expand navigation' }).click();
  await expect(page.getByRole('button', { name: 'Collapse navigation' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  expect(await page.evaluate((key) => localStorage.getItem(key), preferenceKey)).toBe('expanded');
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey)).toEqual(before);
});

test('mobile opens a complete drawer even when the desktop rail is compact', async ({ page }) => {
  await openLocalArchive(page, '/#settings');
  await page.getByRole('button', { name: /Parchment/ }).click();
  await page.getByRole('button', { name: 'Collapse navigation' }).click();
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.getByRole('button', { name: 'Expand navigation' })).toHaveCount(0);
  const menu = page.getByRole('button', { name: 'Open navigation' });
  await menu.click();
  const navigation = page.locator('#archive-navigation');
  await expect(navigation.getByRole('button', { name: 'Close navigation' })).toBeFocused();
  await expect(navigation).toHaveCSS('width', '265px');
  await expect(navigation.getByText('MYTHOS', { exact: true })).toBeVisible();
  await expect(navigation.getByRole('button', { name: 'Overview', exact: true })).toBeVisible();
  await expect(navigation.getByRole('button', { name: /Characters/ })).toBeVisible();
  await assertAccessible(page);
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(page.getByRole('button', { name: 'Expand navigation' })).toBeVisible();
  await expect(navigation).toHaveCSS('width', '72px');
  await assertAccessible(page);
});

test('preference changes follow another tab and unavailable storage leaves the rail usable', async ({
  page,
  context,
}) => {
  await openLocalArchive(page);
  const other = await context.newPage();
  await openLocalArchive(other);
  await page.getByRole('button', { name: 'Collapse navigation' }).click();
  await expect(other.getByRole('button', { name: 'Expand navigation' })).toBeVisible();
  await other.evaluate((key) => localStorage.setItem(key, 'invalid'), preferenceKey);
  await expect(page.getByRole('button', { name: 'Expand navigation' })).toBeVisible();
  await other.evaluate((key) => localStorage.removeItem(key), preferenceKey);
  await expect(page.getByRole('button', { name: 'Collapse navigation' })).toBeVisible();
  await other.close();

  await page.evaluate((key) => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new Error('Preference storage unavailable');
      return original.call(this, name, value);
    };
  }, preferenceKey);
  await page.getByRole('button', { name: 'Collapse navigation' }).click();
  await expect(page.getByRole('button', { name: 'Expand navigation' })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'All Entries' })
    .click();
  await expect(page.getByRole('heading', { name: 'All Entries' })).toBeVisible();
});
