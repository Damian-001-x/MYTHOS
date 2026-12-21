import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openLocalArchive } from './helpers';

const archiveKey = 'mythos-codex.workspace.v1';
const archive = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey);
const file = (name: string, text: string) => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(text) });

test('previews and maps valid files, reports failures and preserves existing data', async ({ page }) => {
  let trackerRequests = 0;
  await page.route('https://tracker.example.invalid/**', async (route) => {
    trackerRequests++;
    await route.abort();
  });
  await openLocalArchive(page, '/#settings');
  const before = await archive(page);
  await page
    .getByLabel('Choose multiple Markdown files')
    .setInputFiles([
      file(
        'scribe.md',
        '# The Mirror Scribe\r\n\r\n    indented text\r\n\r\n![Pixel](https://tracker.example.invalid/pixel.png)',
      ),
      file('same.md', '# Elowen Veyr\n\nA different account.'),
      file('ledger.markdown', 'A private ledger without a heading.'),
      file('too-long.md', 'a'.repeat(50_001)),
      { name: 'bad-utf8.md', mimeType: 'text/markdown', buffer: Buffer.from([0xc3, 0x28]) },
    ]);
  const preview = page.getByRole('dialog', { name: 'Preview Markdown import' });
  await expect(preview).toBeVisible();
  await expect(
    preview.getByText('2 ready · 1 duplicate skipped · 0 not selected · 0 need attention · 2 failed'),
  ).toBeVisible();
  await expect(
    preview.getByText('Not imported: Notes exceed the 50,000-character entry limit. Split this file first.'),
  ).toBeVisible();
  await expect(preview.getByText('Not imported: This file is not valid UTF-8 text.')).toBeVisible();
  await expect(preview.getByLabel('Entry name for file 1')).toHaveValue('The Mirror Scribe');
  await expect(preview.getByLabel('Entry name for file 3')).toHaveValue('ledger');
  await preview.getByText('Preview notes for file 1').click();
  expect(await preview.locator('pre').first().textContent()).toContain('    indented text');
  await preview.getByLabel('Entry type for file 1').selectOption('Character');
  await preview.getByLabel('Entry name for file 2').fill('A Different Elowen');
  await preview.getByLabel('Entry type for file 3').selectOption('Custom');
  await expect(preview.getByText('1 need attention', { exact: false })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Import 2 entries' })).toBeDisabled();
  await preview.getByLabel('Custom type for file 3').fill('Chronicle');
  await expect(preview.getByRole('button', { name: 'Import 3 entries' })).toBeEnabled();
  expect(await archive(page)).toEqual(before);
  const accessibility = await new AxeBuilder({ page })
    .include('dialog[open]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  await preview.getByRole('button', { name: 'Import 3 entries' }).click();
  const report = page.getByRole('dialog', { name: 'Markdown import report' });
  await expect(report).toContainText('3 added · 0 duplicates skipped · 0 not selected · 2 failed');
  await expect(report).toContainText('Added as “ledger” (Chronicle).');
  await expect.poll(async () => (await archive(page)).entries.length).toBe(before.entries.length + 3);
  const after = await archive(page);
  expect(after.entries.slice(3)).toEqual(before.entries);
  expect(after.relationships).toEqual(before.relationships);
  expect(after.collections).toEqual(before.collections);
  expect(after.entries.slice(0, 3)).toMatchObject([
    {
      title: 'The Mirror Scribe',
      type: 'Character',
      status: 'Draft',
      body: expect.stringContaining('    indented text'),
      revisions: [],
    },
    { title: 'A Different Elowen', type: 'Lore', status: 'Draft' },
    { title: 'ledger', type: 'Custom', customType: 'Chronicle', status: 'Draft' },
  ]);
  expect(new Set(after.entries.map((entry: { id: string }) => entry.id)).size).toBe(after.entries.length);
  expect(trackerRequests).toBe(0);
  await report.getByRole('button', { name: 'Done' }).click();
  await page.reload();
  expect((await archive(page)).entries.slice(0, 3)).toEqual(after.entries.slice(0, 3));
  await page.getByRole('button', { name: 'Characters', exact: false }).first().click();
  await page.locator('.entry-card-main').filter({ hasText: 'The Mirror Scribe' }).click();
  await expect(page.getByRole('dialog').locator('.detail-body')).toContainText('[Image omitted: Pixel]');
  expect(trackerRequests).toBe(0);
});

test('skips archived and in-batch duplicate titles unless explicitly kept', async ({ page }) => {
  await openLocalArchive(page, '/#settings');
  await page.evaluate((key) => {
    const value = JSON.parse(localStorage.getItem(key)!);
    value.entries[0].archivedAt = '2025-01-01T00:00:00.000Z';
    localStorage.setItem(key, JSON.stringify(value));
  }, archiveKey);
  await page.reload();
  const before = await archive(page);
  await page
    .getByLabel('Choose multiple Markdown files')
    .setInputFiles([
      file('archived.md', '# ＥＬＯＷＥＮ ＶＥＹＲ\nArchive match'),
      file('new.md', '# A Secret Atlas\nFirst'),
      file('duplicate.md', '# a secret atlas\nSecond'),
      file('ignored.md', '# Ignored\nNo entry'),
    ]);
  const preview = page.getByRole('dialog', { name: 'Preview Markdown import' });
  await expect(preview).toContainText('2 ready · 2 duplicates skipped');
  await preview.getByLabel(/ignored\.md/).uncheck();
  await expect(preview).toContainText('1 ready · 2 duplicates skipped · 1 not selected');
  await expect(preview).toContainText('title matches an existing or archived entry');
  await expect(preview).toContainText('title matches an earlier selected file');
  await preview.getByLabel('Keep matching titles as separate entries').check();
  await expect(preview).toContainText('3 ready · 0 duplicates skipped · 1 not selected');
  await preview.getByLabel('Skip matching titles (recommended)').check();
  await preview.getByRole('button', { name: 'Import 1 entry' }).click();
  const report = page.getByRole('dialog', { name: 'Markdown import report' });
  await expect(report).toContainText('1 added · 2 duplicates skipped · 1 not selected · 0 failed');
  await expect.poll(async () => (await archive(page)).entries.length).toBe(before.entries.length + 1);
  const after = await archive(page);
  expect(after.entries[0]).toMatchObject({ title: 'A Secret Atlas', body: 'First' });
  expect(after.entries.slice(1)).toEqual(before.entries);
  expect(
    after.entries.find((entry: { title: string }) => entry.title === 'Elowen Veyr').archivedAt,
  ).toBeTruthy();
  await report.getByRole('button', { name: 'Done' }).click();

  await page
    .getByLabel('Choose multiple Markdown files')
    .setInputFiles([file('again.md', '# A Secret Atlas\nNew content')]);
  const second = page.getByRole('dialog', { name: 'Preview Markdown import' });
  await expect(second.getByRole('button', { name: 'Import 0 entries' })).toBeDisabled();
  await second.getByLabel('Keep matching titles as separate entries').check();
  await second.getByRole('button', { name: 'Import 1 entry' }).click();
  await expect
    .poll(
      async () =>
        (await archive(page)).entries.filter((entry: { title: string }) => entry.title === 'A Secret Atlas')
          .length,
    )
    .toBe(2);
});

test('rejects overly large selections without reading or changing the archive', async ({ page }) => {
  await openLocalArchive(page, '/#settings');
  const before = await archive(page);
  const input = page.getByLabel('Choose multiple Markdown files');
  await input.setInputFiles(Array.from({ length: 51 }, (_, index) => file(`${index}.md`, '# Note')));
  await expect(page.getByRole('alert')).toContainText('no more than 50');
  await expect(page.getByRole('dialog', { name: 'Preview Markdown import' })).toHaveCount(0);
  await input.setInputFiles([
    { name: 'huge.md', mimeType: 'text/markdown', buffer: Buffer.alloc(2_000_001, 97) },
  ]);
  await expect(page.getByRole('alert')).toContainText('at most 2 MB');
  await expect(page.getByRole('dialog', { name: 'Preview Markdown import' })).toHaveCount(0);
  expect(await archive(page)).toEqual(before);
});

test('blocks an import when another tab changes browser storage', async ({ page, context }) => {
  await openLocalArchive(page, '/#settings');
  await page
    .getByLabel('Choose multiple Markdown files')
    .setInputFiles([file('pending.md', '# Pending import\nText')]);
  const preview = page.getByRole('dialog', { name: 'Preview Markdown import' });
  await expect(preview.getByRole('button', { name: 'Import 1 entry' })).toBeEnabled();
  const other = await context.newPage();
  await openLocalArchive(other);
  await other.getByRole('button', { name: 'New entry', exact: true }).first().click();
  await other
    .getByRole('dialog')
    .getByLabel(/Entry name/)
    .fill('Written in a second tab');
  await other.getByRole('dialog').getByRole('button', { name: 'Create entry' }).click();
  await expect(preview.getByRole('alert')).toContainText('Browser storage needs attention');
  await expect(preview.getByRole('button', { name: 'Import 1 entry' })).toBeDisabled();
  expect(JSON.stringify(await archive(page))).toContain('Written in a second tab');
  expect(JSON.stringify(await archive(page))).not.toContain('Pending import');
  await other.close();
});

test('discards a pending file read if the user leaves settings', async ({ page }) => {
  await openLocalArchive(page, '/#settings');
  const before = await archive(page);
  await page.evaluate(() => {
    const original = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      if (this.name !== 'slow.md') return original.call(this);
      return new Promise<ArrayBuffer>((resolve, reject) => {
        (window as Window & { releaseMarkdownRead?: () => void }).releaseMarkdownRead = () => {
          void original.call(this).then(resolve, reject);
        };
      });
    };
  });
  await page
    .getByLabel('Choose multiple Markdown files')
    .setInputFiles([file('slow.md', '# Late file\nNotes')]);
  await expect(page.getByRole('button', { name: 'Reading Markdown files…' })).toBeDisabled();
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  await page.evaluate(() =>
    (window as Window & { releaseMarkdownRead?: () => void }).releaseMarkdownRead?.(),
  );
  await page.waitForTimeout(200);
  await expect(page.getByRole('dialog', { name: 'Preview Markdown import' })).toHaveCount(0);
  expect(await archive(page)).toEqual(before);
});

test('does not interrupt an editor opened while either kind of Markdown file is being read', async ({
  page,
}) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.evaluate(() => {
    const original = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      if (this.name !== 'slow.md') return original.call(this);
      return new Promise<ArrayBuffer>((resolve, reject) => {
        (window as Window & { releaseMarkdownRead?: () => void }).releaseMarkdownRead = () => {
          void original.call(this).then(resolve, reject);
        };
      });
    };
  });
  const slow = file('slow.md', '# Late file\nNotes');
  await page.getByLabel('Choose multiple Markdown files').setInputFiles([slow]);
  await expect(page.getByRole('button', { name: 'Reading Markdown files…' })).toBeDisabled();
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  let editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('Work already in progress');
  await page.evaluate(() =>
    (window as Window & { releaseMarkdownRead?: () => void }).releaseMarkdownRead?.(),
  );
  await expect(page.locator('.markdown-import-feedback')).toContainText('Another dialog opened');
  await expect(editor.getByLabel(/Entry name/)).toHaveValue('Work already in progress');
  await expect(page.getByRole('dialog', { name: 'Preview Markdown import' })).toHaveCount(0);
  await editor.getByRole('button', { name: 'Cancel' }).click();

  await page.getByLabel('Choose a Markdown file').setInputFiles(slow);
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('Another unsaved entry');
  await page.evaluate(() =>
    (window as Window & { releaseMarkdownRead?: () => void }).releaseMarkdownRead?.(),
  );
  await expect(page.locator('.toast')).toContainText('another dialog opened');
  await expect(editor.getByLabel(/Entry name/)).toHaveValue('Another unsaved entry');
});

test('preserves an exportable in-memory import when browser storage runs out', async ({ page }) => {
  await openLocalArchive(page, '/#settings');
  const before = await archive(page);
  await page.evaluate((key) => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key && value.includes('A quota test entry'))
        throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
      return original.call(this, name, value);
    };
  }, archiveKey);
  await page
    .getByLabel('Choose multiple Markdown files')
    .setInputFiles([file('quota.md', '# A quota test entry\nNew notes')]);
  await page
    .getByRole('dialog', { name: 'Preview Markdown import' })
    .getByRole('button', { name: 'Import 1 entry' })
    .click();
  const report = page.getByRole('dialog', { name: 'Markdown import report' });
  await expect(report).toContainText('in-memory archive');
  await report.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('alert')).toContainText('only in memory');
  expect(await archive(page)).toEqual(before);
  const download = page.waitForEvent('download');
  await page.locator('.settings-actions').getByRole('button', { name: 'Export JSON backup' }).click();
  const backup = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  expect(backup.entries[0]).toMatchObject({ title: 'A quota test entry', body: 'New notes' });
  expect(backup.entries.slice(1)).toEqual(before.entries);
});

test('protects preview edits and fits a keyboard-accessible narrow screen', async ({ page }) => {
  let accept = false;
  page.on('dialog', (dialog) => (accept ? dialog.accept() : dialog.dismiss()));
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openLocalArchive(page, '/#settings');
  await page.getByRole('button', { name: /Parchment/ }).click();
  await page
    .getByLabel('Choose multiple Markdown files')
    .setInputFiles([
      file('a-very-long-name-for-a-file-that-should-wrap-without-horizontal-overflow.md', '# First\nContent'),
    ]);
  const preview = page.getByRole('dialog', { name: 'Preview Markdown import' });
  await preview.getByLabel('Entry name for file 1').fill('Edited title');
  expect(await preview.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const accessibility = await new AxeBuilder({ page })
    .include('dialog[open]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(preview).toBeVisible();
  await expect(preview.getByLabel('Entry name for file 1')).toHaveValue('Edited title');
  accept = true;
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  expect(JSON.stringify(await archive(page))).not.toContain('Edited title');
});
