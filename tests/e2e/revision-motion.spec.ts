import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createSampleWorkspace, snapshotEntry, updateEntry } from '../../src/lib/archive';
import { openLocalArchive } from './helpers';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page);
});

test('compares any two saved versions, labels text changes, and restores without erasing history', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Entry name/).fill('The Observatory');
  await dialog.getByLabel(/Story & notes/).fill('A first line\nOld constellation\nA shared ending');
  await dialog.getByRole('button', { name: 'Create entry' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Edit entry' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Entry name/).fill('The Observatory II');
  await dialog.getByLabel(/Story & notes/).fill('A first line\nMiddle constellation\nA shared ending');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Edit entry' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Entry name/).fill('The Observatory III');
  await dialog.getByLabel(/Story & notes/).fill('A first line\nFinal constellation\nA shared ending');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: /Revision history/ }).click();
  await dialog.getByText('Compare any two versions').click();
  await dialog.getByLabel('First version').selectOption('version:1');
  await dialog.getByLabel('Second version').selectOption('version:0');
  const workbench = dialog.locator('.revision-workbench');
  await expect(workbench.getByText('2 fields differ.')).toBeVisible();
  await expect(workbench.getByText('The Observatory', { exact: true })).toBeVisible();
  await expect(workbench.getByText('The Observatory II', { exact: true })).toBeVisible();
  await expect(workbench.locator('.is-removed')).toContainText('Old constellation');
  await expect(workbench.locator('.is-added')).toContainText('Middle constellation');
  await expect(workbench.locator('.is-unchanged').first()).toContainText('A first line');
  await expect(workbench).not.toContainText('Final constellation');
  await dialog.getByLabel('Second version').selectOption('current');
  await expect(workbench.locator('.is-added')).toContainText('Final constellation');
  await dialog.getByLabel('Second version').selectOption('version:1');
  await expect(workbench.getByText('No differences between these versions.')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const accessibility = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);

  await dialog.locator('.revision-item').nth(1).getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'The Observatory', exact: true })).toBeVisible();
  await expect(dialog.locator('.revision-item')).toHaveCount(3);
  await expect(dialog.locator('.revision-item').first()).toContainText('The Observatory III');
  await dialog.getByRole('tab', { name: 'Overview' }).click();
  await expect(dialog.locator('.detail-body')).toContainText('Old constellation');
});

test('allows inspection but never restores an ambiguous imported revision ID', async ({ page }) => {
  const workspace = createSampleWorkspace();
  const changed = updateEntry(workspace.entries[0], {
    ...snapshotEntry(workspace.entries[0]),
    title: 'Changed title',
  });
  changed.revisions.push({ ...changed.revisions[0], snapshot: snapshotEntry(changed) });
  workspace.entries[0] = changed;
  await page.evaluate(
    (data) => localStorage.setItem('mythos-codex.workspace.v1', JSON.stringify(data)),
    workspace,
  );
  await page.reload();
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  await page.locator('.entry-card-main').filter({ hasText: 'Changed title' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: /Revision history/ }).click();
  await expect(dialog.getByText(/duplicate IDs/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Restore', exact: true })).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: 'Restore', exact: true }).first()).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Restore', exact: true }).last()).toBeDisabled();
  await dialog.getByText('Compare any two versions').click();
  await expect(dialog.getByLabel('First version').locator('option')).toHaveCount(3);
});

test('keeps the entry actions keyboard accessible and closes the menu before the drawer', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  await page.locator('.entry-card-main').first().click();
  const dialog = page.getByRole('dialog');
  await page.setViewportSize({ width: 390, height: 420 });
  await dialog.locator('.detail-scroll').evaluate((element) => {
    const trigger = element.querySelector('summary[aria-label="Entry actions"]')!.getBoundingClientRect();
    const viewport = element.getBoundingClientRect();
    element.scrollTop += trigger.bottom - (viewport.bottom - 20);
  });
  const trigger = dialog.getByRole('button', { name: 'Entry actions' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'View revision history' })).toBeVisible();
  await expect(dialog.locator('.entry-action-menu')).toHaveAttribute('data-vertical', 'up');
  const bounds = await dialog.locator('.entry-action-menu').evaluate((element) => ({
    panel: element.querySelector('.entry-action-popover')!.getBoundingClientRect().toJSON(),
    scroll: element.closest('.detail-scroll')!.getBoundingClientRect().toJSON(),
  }));
  expect(bounds.panel.top).toBeGreaterThanOrEqual(bounds.scroll.top);
  expect(bounds.panel.right).toBeLessThanOrEqual(bounds.scroll.right);
  const accessibility = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(trigger).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'View revision history' })).toBeHidden();
  await trigger.click();
  await dialog.getByRole('button', { name: 'View revision history' }).click();
  await expect(dialog.getByRole('tab', { name: /Revision history/ })).toBeFocused();
  await expect(dialog.getByRole('tabpanel', { name: /Revision history/ })).toBeVisible();
});

test('keeps favorites and the view toggle usable with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  const favorite = page.locator('.entry-card .favorite-button').first();
  const before = await favorite.getAttribute('aria-pressed');
  await favorite.click();
  await expect(favorite).toHaveAttribute('aria-pressed', before === 'true' ? 'false' : 'true');
  await expect(favorite.locator('svg.lucide-heart')).toHaveCount(1);
  await page.getByRole('button', { name: 'List view' }).click();
  await expect(page.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.archive-list-row').first()).toBeVisible();
  await page.getByRole('button', { name: 'Grid view' }).click();
  const card = page.locator('.entry-card').first();
  await card.hover();
  expect(await card.evaluate((element) => getComputedStyle(element).transform)).toBe('none');
});

test('expands search and gives artwork a small velocity response that settles', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const search = page.getByRole('button', { name: /Search your archive/ });
  const initialWidth = (await search.boundingBox())!.width;
  await search.hover();
  await expect.poll(async () => (await search.boundingBox())!.width).toBeGreaterThan(initialWidth + 10);
  await search.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog').getByLabel('Search archive')).toBeFocused();
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();

  const card = page.locator('.entry-card').first();
  const tilt = await card.evaluate((element) => {
    element.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: 10 }),
    );
    element.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: 30 }),
    );
    return (element as HTMLElement).style.getPropertyValue('--velocity-tilt');
  });
  expect(Math.abs(Number.parseFloat(tilt))).toBeGreaterThan(0);
  expect(Math.abs(Number.parseFloat(tilt))).toBeLessThanOrEqual(0.9);
  await expect
    .poll(() =>
      card.evaluate((element) => (element as HTMLElement).style.getPropertyValue('--velocity-tilt')),
    )
    .toBe('0deg');
});
