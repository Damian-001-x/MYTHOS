import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openLocalArchive } from './helpers';

const archiveKey = 'mythos-codex.workspace.v1';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page);
});

test('adds optional type-specific details without overwriting values and preserves revisions and backups', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  let editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('The silver archivist');
  await editor.getByText('Structured details').click();
  await expect(editor.getByRole('heading', { name: 'Explore character detail groups' })).toBeVisible();
  const identity = editor.locator('.detail-template-group').filter({ hasText: 'Identity' });
  await identity.locator('summary').click();
  await expect(identity).toContainText('Birth date');
  await identity.getByRole('button', { name: 'Add Identity details' }).click();
  await expect(editor.getByRole('status').filter({ hasText: 'Added 10 details' })).toBeVisible();
  await expect(identity.getByRole('button', { name: 'Present: Titles' })).toBeVisible();
  await expect(editor.getByLabel('Detail 1 name')).toHaveValue('Titles');
  const accessibility = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  await editor.getByLabel('Detail 1 value').fill('The Keeper of Dawn');
  await identity.getByRole('button', { name: 'Add Identity details' }).click();
  await expect(editor.getByRole('status').filter({ hasText: 'already present' })).toBeVisible();
  await expect(editor.getByLabel('Detail 1 value')).toHaveValue('The Keeper of Dawn');
  await expect(editor.locator('.structured-field-row')).toHaveCount(10);
  const personality = editor.locator('.detail-template-group').filter({ hasText: 'Personality' });
  await personality.locator('summary').click();
  await personality.getByRole('button', { name: 'Add Personality details' }).click();
  await expect(editor.locator('.structured-field-row')).toHaveCount(17);
  await editor.getByRole('button', { name: 'Create entry' }).click();

  let detail = page.getByRole('dialog');
  await expect(detail.getByText('The Keeper of Dawn')).toBeVisible();
  await detail.getByRole('button', { name: 'Edit entry' }).click();
  editor = page.getByRole('dialog');
  await editor.getByText('Structured details').click();
  await expect(editor.getByLabel('Detail 1 value')).toHaveValue('The Keeper of Dawn');
  const story = editor.locator('.detail-template-group').filter({ hasText: 'Story' });
  await story.locator('summary').click();
  await story.getByRole('button', { name: 'Add Story details' }).click();
  await editor.getByRole('button', { name: 'Save changes' }).click();
  detail = page.getByRole('dialog');
  await expect(detail.getByText('The Keeper of Dawn')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate((key) => {
        const entry = JSON.parse(localStorage.getItem(key)!).entries.find(
          (item: { title: string }) => item.title === 'The silver archivist',
        );
        return {
          fields: entry.fields.length,
          title: entry.fields[0].value,
          revisionTitle: entry.revisions[0]?.snapshot.fields[0].value,
        };
      }, archiveKey),
    )
    .toEqual({ fields: 22, title: 'The Keeper of Dawn', revisionTitle: 'The Keeper of Dawn' });
  await detail.getByRole('button', { name: 'Close dialog' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON backup' }).click();
  const backup = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  const saved = backup.entries.find((item: { title: string }) => item.title === 'The silver archivist');
  expect(backup.schemaVersion).toBe(3);
  expect(saved.fields).toHaveLength(22);
  expect(saved.fields[0]).toEqual({ label: 'Titles', value: 'The Keeper of Dawn' });
  expect(saved.revisions[0].snapshot.fields[0].value).toBe('The Keeper of Dawn');
});

test('restores optional prompts and values in an interrupted draft', async ({ page }) => {
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  let editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('An unfinished profile');
  await editor.getByText('Structured details').click();
  const identity = editor.locator('.detail-template-group').filter({ hasText: 'Identity' });
  await identity.locator('summary').click();
  await identity.getByRole('button', { name: 'Add Identity details' }).click();
  await editor.getByLabel('Detail 1 value').fill('The unfinished title');
  await expect(editor.getByText('Draft saved on this device.', { exact: false })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  editor = page.getByRole('dialog');
  await editor.getByRole('button', { name: 'Restore saved draft' }).click();
  await editor.getByText('Structured details').click();
  await expect(editor.getByLabel('Detail 1 name')).toHaveValue('Titles');
  await expect(editor.getByLabel('Detail 1 value')).toHaveValue('The unfinished title');
  await expect(editor.locator('.structured-field-row')).toHaveCount(10);
  await editor.getByRole('button', { name: 'Create entry' }).click();
  await expect(page.getByRole('dialog').getByText('The unfinished title')).toBeVisible();
});

test('does not partially insert a group when the remaining slots are insufficient', async ({ page }) => {
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    const entry = archive.entries.find((item: { id: string }) => item.id === 'el-01');
    entry.fields = Array.from({ length: 29 }, (_, index) => ({
      label: `Custom ${index}`,
      value: `Keep ${index}`,
    }));
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  await page
    .getByRole('region', { name: 'Favorite entries' })
    .getByRole('button', { name: /Elowen Veyr/ })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Edit entry' }).click();
  const editor = page.getByRole('dialog');
  await editor.getByText('Structured details').click();
  const identity = editor.locator('.detail-template-group').filter({ hasText: 'Identity' });
  await identity.locator('summary').click();
  await identity.getByRole('button', { name: 'Add Identity details' }).click();
  await expect(editor.getByRole('status').filter({ hasText: 'only 1 remains' })).toBeVisible();
  await expect(editor.locator('.structured-field-row')).toHaveCount(29);
  await expect(editor.getByLabel('Detail 1 value')).toHaveValue('Keep 0');
  await editor.getByRole('button', { name: 'Use suggested fields' }).click();
  await expect(editor.getByRole('status').filter({ hasText: 'nothing was changed' })).toBeVisible();
  await expect(editor.locator('.structured-field-row')).toHaveCount(29);
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect
    .poll(() =>
      page.evaluate((key) => {
        const entry = JSON.parse(localStorage.getItem(key)!).entries.find(
          (item: { id: string }) => item.id === 'el-01',
        );
        return [entry.fields.length, entry.fields[0].value, entry.revisions.length];
      }, archiveKey),
    )
    .toEqual([29, 'Keep 0', 0]);
  await page.getByRole('dialog').getByRole('button', { name: 'Edit entry' }).click();
  const reopened = page.getByRole('dialog');
  await reopened.getByText('Structured details').click();
  const reopenedIdentity = reopened.locator('.detail-template-group').filter({ hasText: 'Identity' });
  await reopenedIdentity.locator('summary').click();
  await reopenedIdentity.getByRole('button', { name: 'Add: Birth date' }).click();
  await expect(reopened.getByRole('status').filter({ hasText: 'Added 1 detail.' })).toBeVisible();
  await expect(reopened.getByLabel('Detail 30 name')).toHaveValue('Birth date');
  await reopenedIdentity.getByRole('button', { name: 'Present: Birth date' }).click();
  await expect(reopened.getByRole('status').filter({ hasText: 'already present' })).toBeVisible();
  await expect(reopened.locator('.structured-field-row')).toHaveCount(30);
  await reopened.getByRole('button', { name: 'Save changes' }).click();
  await expect
    .poll(() =>
      page.evaluate((key) => {
        const entry = JSON.parse(localStorage.getItem(key)!).entries.find(
          (item: { id: string }) => item.id === 'el-01',
        );
        return [entry.fields.length, entry.fields[0].value, entry.fields[29].label, entry.revisions.length];
      }, archiveKey),
    )
    .toEqual([30, 'Keep 0', 'Birth date', 1]);
});

test('can still reuse as many custom names as fit when other entries have more than the limit', async ({
  page,
}) => {
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    for (let source = 0; source < 2; source += 1) {
      const entry = archive.entries[source];
      entry.type = 'Custom';
      entry.customType = 'Vehicle';
      entry.fields = Array.from({ length: source === 0 ? 30 : 10 }, (_, index) => ({
        label: `Field ${source * 30 + index + 1}`,
        value: `Private source ${source}-${index}`,
      }));
    }
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('Entry type').selectOption('Custom');
  await editor.getByLabel(/Custom type name/).fill('Vehicle');
  await editor.getByText('Structured details').click();
  await editor.getByRole('button', { name: 'Add detail' }).click();
  await editor.getByLabel('Detail 1 name').fill('Field 1');
  await editor.getByLabel('Detail 1 value').fill('Keep my own value');
  await editor.getByRole('button', { name: 'Use fields from other Vehicle entries' }).click();
  await expect(editor.locator('.structured-field-row')).toHaveCount(30);
  await expect(editor.getByLabel('Detail 1 value')).toHaveValue('Keep my own value');
  await expect(editor.getByLabel('Detail 2 name')).toHaveValue('Field 2');
  await expect(editor.getByLabel('Detail 2 value')).toHaveValue('');
  await expect(editor.getByLabel('Detail 30 name')).toHaveValue('Field 30');
  await expect(editor.getByLabel('Detail 30 value')).toHaveValue('');
  await expect(editor.getByRole('button', { name: 'Add detail', exact: true })).toBeDisabled();
});

test('changes available prompts with the entry type and stays keyboard accessible on mobile', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: /Parchment/ }).click();
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('Entry type').selectOption('World');
  const structured = editor.locator('.structured-fields');
  const toggle = structured.locator(':scope > summary');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(editor.getByRole('heading', { name: 'Explore world detail groups' })).toBeVisible();
  await expect(editor.getByRole('heading', { name: 'Explore character detail groups' })).toHaveCount(0);
  const place = editor.locator('.detail-template-group').filter({ hasText: 'Place' });
  await place.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(place).toContainText('Environment');
  await place.getByRole('button', { name: 'Add: Environment' }).focus();
  await page.keyboard.press('Enter');
  await expect(editor.getByRole('status').filter({ hasText: 'Added 1 detail.' })).toBeVisible();
  await expect(editor.getByLabel('Detail 1 name')).toHaveValue('Environment');
  await place.getByRole('button', { name: 'Add Place details' }).focus();
  await page.keyboard.press('Enter');
  await expect(editor.getByRole('status').filter({ hasText: 'Added 4 details' })).toBeVisible();
  await expect(editor.locator('.structured-field-row')).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
});
