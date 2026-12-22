import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { strToU8, zipSync } from 'fflate';
import { openLocalArchive } from './helpers';

const archiveKey = 'mythos-codex.workspace.v1';

test('previews Markdown from a ZIP and imports only selected new entries', async ({ page }) => {
  await openLocalArchive(page, '/#settings');
  const before = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey);
  const zip = zipSync({
    'README.md': strToU8('# Export instructions\nNot an entry.'),
    'entries/new.md': strToU8('# The Moonlit Scribe\n\n    A private story.'),
    'entries/duplicate.md': strToU8('# Elowen Veyr\nAnother account.'),
    'media/image.png': new Uint8Array([1, 2, 3]),
  });
  await page.getByLabel('Choose a Markdown ZIP').setInputFiles({
    name: 'stories.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(zip),
  });
  const preview = page.getByRole('dialog', { name: 'Preview Markdown import' });
  await expect(preview).toBeVisible();
  await expect(preview).toContainText('A top-level README was also skipped');
  await expect(preview).toContainText('1 ready · 1 duplicate skipped');
  await expect(preview.getByLabel('Entry name for file 1')).toHaveValue('The Moonlit Scribe');
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey)).toEqual(before);
  const accessibility = await new AxeBuilder({ page })
    .include('dialog[open]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  await preview.getByRole('button', { name: 'Import 1 entry' }).click();
  await expect(page.getByRole('dialog', { name: 'Markdown import report' })).toContainText(
    '1 added · 1 duplicate skipped',
  );
  await expect
    .poll(
      async () =>
        (await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey)).entries.length,
    )
    .toBe(before.entries.length + 1);
  const after = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey);
  expect(after.entries[0]).toMatchObject({
    title: 'The Moonlit Scribe',
    body: '    A private story.',
    status: 'Draft',
  });
  expect(after.entries.slice(1)).toEqual(before.entries);
  expect(after.relationships).toEqual(before.relationships);
  expect(after.collections).toEqual(before.collections);
  expect(after.savedViews).toEqual(before.savedViews);
});

test('rejects an unsafe ZIP without changing the archive', async ({ page }) => {
  await openLocalArchive(page, '/#settings');
  const before = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey);
  const zip = zipSync({ '../escape.md': strToU8('# Not imported') });
  await page.getByLabel('Choose a Markdown ZIP').setInputFiles({
    name: 'unsafe.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(zip),
  });
  await expect(page.locator('.markdown-import-feedback')).toContainText('unsafe');
  await expect(page.getByRole('dialog', { name: 'Preview Markdown import' })).toHaveCount(0);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey)).toEqual(before);
});

test('offers a script-free local reading copy for the browser print or PDF dialog', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await openLocalArchive(page, '/#settings');
  await page.getByRole('button', { name: 'Print / save as PDF' }).click();
  const dialog = page.getByRole('dialog', { name: 'Print or save as PDF' });
  await expect(dialog).toContainText('not a backup');
  const iframe = dialog.locator('iframe[title="Printable archive preview"]');
  await expect(iframe).toHaveAttribute('sandbox', 'allow-same-origin allow-modals');
  await expect(dialog.getByRole('button', { name: 'Open print dialog' })).toBeEnabled();
  await expect(
    page.frameLocator('iframe[title="Printable archive preview"]').getByRole('heading', { name: 'Contents' }),
  ).toBeVisible();
  const accessibility = await new AxeBuilder({ page })
    .include('dialog[open]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  await page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title="Printable archive preview"]');
    if (!frame?.contentWindow) throw new Error('Print preview is unavailable');
    (window as Window & { printCalled?: boolean }).printCalled = false;
    frame.contentWindow.print = () => {
      (window as Window & { printCalled?: boolean }).printCalled = true;
    };
  });
  await dialog.getByRole('button', { name: 'Open print dialog' }).click();
  expect(await page.evaluate(() => (window as Window & { printCalled?: boolean }).printCalled)).toBe(true);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Print / save as PDF' })).toBeFocused();
  expect(pageErrors).toEqual([]);
});
