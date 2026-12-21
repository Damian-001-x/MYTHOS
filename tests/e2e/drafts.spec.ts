import { openLocalArchive } from './helpers';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const archiveKey = 'mythos-codex.workspace.v1';
const prefix = 'mythos-codex.editor-draft.v1.';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page);
  await expect.poll(() => page.evaluate((key) => !!localStorage.getItem(key), archiveKey)).toBe(true);
});

test('restores an interrupted new-entry draft and clears it only after a durable save', async ({ page }) => {
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  let editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('The interrupted idea');
  await editor.getByLabel(/Story & notes/).fill('A story worth recovering.');
  await expect(editor.getByText('Draft saved on this device.', { exact: false })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  editor = page.getByRole('dialog');
  await expect(editor.getByText('An unsaved draft from', { exact: false })).toBeVisible();
  const accessibility = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  await editor.getByRole('button', { name: 'Restore saved draft' }).click();
  await expect(editor.getByLabel(/Entry name/)).toHaveValue('The interrupted idea');
  await expect(editor.getByLabel(/Story & notes/)).toHaveValue('A story worth recovering.');
  await editor.getByRole('button', { name: 'Create entry' }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'The interrupted idea' })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate((p) => Object.keys(localStorage).filter((key) => key.startsWith(p)).length, prefix),
    )
    .toBe(0);
});

test('warns if a recovered draft was based on an older saved entry', async ({ page }) => {
  await page.getByRole('button', { name: 'Characters', exact: false }).first().click();
  await page.locator('.entry-card-main').filter({ hasText: 'Elowen Veyr' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Edit entry' }).click();
  let editor = page.getByRole('dialog');
  await editor.getByLabel('Short description').fill('An unfinished local change.');
  await expect(editor.getByText('Draft saved on this device.', { exact: false })).toBeVisible();
  await page.evaluate((key) => {
    const saved = JSON.parse(localStorage.getItem(key)!);
    const entry = saved.entries.find((item: { title: string }) => item.title === 'Elowen Veyr');
    entry.summary = 'A newer saved version.';
    entry.updatedAt = '2026-12-20T16:30:00.000Z';
    localStorage.setItem(key, JSON.stringify(saved));
  }, archiveKey);
  await page.reload();
  await page.locator('.entry-card-main').filter({ hasText: 'Elowen Veyr' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Edit entry' }).click();
  editor = page.getByRole('dialog');
  await expect(
    editor.getByText('The saved entry has changed since this draft.', { exact: false }),
  ).toBeVisible();
  await editor.getByRole('button', { name: 'Restore saved draft' }).click();
  await expect(editor.getByLabel('Short description')).toHaveValue('An unfinished local change.');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('dialog').locator('.detail-summary')).toHaveText('An unfinished local change.');
});

test('preserves an unreadable draft until it is explicitly downloaded or discarded', async ({ page }) => {
  await page.evaluate(
    ({ archiveKey: key, prefix: p }) => {
      const scope = JSON.parse(localStorage.getItem(key)!)._localDraftScope;
      localStorage.setItem(`${p}${JSON.stringify([scope, null])}`, '{unreadable draft');
    },
    { archiveKey, prefix },
  );
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  await expect(editor.getByText('A saved draft could not be read.', { exact: false })).toBeVisible();
  const download = page.waitForEvent('download');
  await editor.getByRole('button', { name: 'Download draft recovery' }).click();
  expect((await download).suggestedFilename()).toBe('mythos-draft-recovery.txt');
  await editor.getByRole('button', { name: 'Discard saved draft' }).click();
  await expect(editor.getByLabel(/Entry name/)).toBeEditable();
});

test('warns when draft storage fails but still permits saving the archive', async ({ page }) => {
  await page.evaluate((p) => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith(p)) throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  }, prefix);
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('A draft without space');
  await expect(editor.getByRole('alert')).toContainText('Could not save the draft');
  await editor.getByRole('button', { name: 'Create entry' }).click();
  await expect(
    page.getByRole('dialog').getByRole('heading', { name: 'A draft without space' }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), archiveKey))
    .toContain('A draft without space');
});

test('does not overwrite a newer draft from another tab', async ({ page, context }) => {
  const other = await context.newPage();
  other.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(other);
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  await other.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const first = page.getByRole('dialog');
  const second = other.getByRole('dialog');
  await first.getByLabel(/Entry name/).fill('First tab draft');
  await expect(first.getByText('Draft saved on this device.', { exact: false })).toBeVisible();
  await second.getByLabel(/Entry name/).fill('Second tab draft');
  await expect(second.getByRole('alert')).toContainText('Another tab changed this draft');
  await second.getByRole('button', { name: 'Cancel' }).click();
  const raw = await page.evaluate((p) => {
    const key = Object.keys(localStorage).find((item) => item.startsWith(p));
    return key ? localStorage.getItem(key) : '';
  }, prefix);
  expect(raw).toContain('First tab draft');
  expect(raw).not.toContain('Second tab draft');
  await other.close();
});

test('keeps the draft if committing the entry cannot reach browser storage', async ({ page }) => {
  await page.evaluate((key) => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
      return original.call(this, name, value);
    };
  }, archiveKey);
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('Saved only in memory');
  await expect(editor.getByText('Draft saved on this device.', { exact: false })).toBeVisible();
  await editor.getByRole('button', { name: 'Create entry' }).click();
  await expect(page.getByText('Could not save to browser storage.', { exact: false })).toBeVisible();
  const draft = await page.evaluate((p) => {
    const key = Object.keys(localStorage).find((item) => item.startsWith(p));
    return key ? localStorage.getItem(key) : '';
  }, prefix);
  expect(draft).toContain('Saved only in memory');
  await page.reload();
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Restore saved draft' }).click();
  await expect(page.getByRole('dialog').getByLabel(/Entry name/)).toHaveValue('Saved only in memory');
});

test('flushes recent editor changes on pagehide before the debounce completes', async ({ page }) => {
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  await page
    .getByRole('dialog')
    .getByLabel(/Entry name/)
    .fill('A last-second thought');
  await page.reload();
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Restore saved draft' }).click();
  await expect(page.getByRole('dialog').getByLabel(/Entry name/)).toHaveValue('A last-second thought');
});

test('can recover a draft from an archive replaced in this browser', async ({ page }) => {
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  let editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('A draft from another universe');
  await editor.getByLabel(/Story & notes/).fill('Keep every recovered word.');
  await expect(editor.getByText('Draft saved on this device.', { exact: false })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Start an empty universe' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const recovery = page.getByRole('region', { name: 'Local draft recovery' });
  await expect(recovery.getByText('A draft from another universe')).toBeVisible();
  await recovery.getByRole('button', { name: 'Restore as new' }).click();
  editor = page.getByRole('dialog');
  await expect(editor.getByLabel(/Entry name/)).toHaveValue('A draft from another universe');
  await expect(editor.getByLabel(/Story & notes/)).toHaveValue('Keep every recovered word.');
  await editor.getByRole('button', { name: 'Create entry' }).click();
  await expect(
    page.getByRole('dialog').getByRole('heading', { name: 'A draft from another universe' }),
  ).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await expect(recovery.getByText('No local drafts to recover.')).toBeVisible();
});
