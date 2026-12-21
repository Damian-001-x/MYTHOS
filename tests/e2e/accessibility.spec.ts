import { openLocalArchive } from './helpers';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function expectNoWcagViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
}

test('core screens have no automatically detectable WCAG A/AA violations', async ({ page }) => {
  await openLocalArchive(page);
  await expectNoWcagViolations(page);
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  await expectNoWcagViolations(page);
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  await expectNoWcagViolations(page);
  await page.locator('.entry-card-main').first().click();
  await expect(page.getByRole('dialog').locator('.detail-body')).toContainText('Once a scholar');
  await expectNoWcagViolations(page);
  await page.getByRole('tab', { name: /Revision history/ }).click();
  await expectNoWcagViolations(page);
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await expectNoWcagViolations(page);
  await page.getByRole('button', { name: 'New collection' }).click();
  await expectNoWcagViolations(page);
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Relationship Web', exact: true }).click();
  await expectNoWcagViolations(page);
  await page.getByRole('button', { name: 'Timeline', exact: false }).first().click();
  await expectNoWcagViolations(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expectNoWcagViolations(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoWcagViolations(page);
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await expectNoWcagViolations(page);
});
