import { openLocalArchive } from './helpers';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page);
});

test('explores the sample universe and searches across connections', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'Welcome back, Archivist.' })).toBeVisible();
  await expect(page.getByText('10 entries in this world')).toBeVisible();
  await page.keyboard.press('Control+k');
  const search = page.getByRole('dialog');
  await search.getByLabel('Search archive').fill('Astral Compass');
  await expect(search.getByRole('button', { name: /Elowen Veyr/ })).toBeVisible();
  await search.getByRole('button', { name: /The Astral Compass/ }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'The Astral Compass' })).toBeVisible();
  await expect(page.getByRole('dialog').getByText('guardian of · incoming')).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Explore universe' }).click();
  await expect(page.getByRole('heading', { name: /All entries/ })).toBeVisible();
  await page.getByLabel('Search All entries').fill('Elowen');
  await expect(page.locator('.entry-card-main').filter({ hasText: 'Elowen Veyr' })).toBeVisible();
});

test('creates, edits, restores, connects, archives, and recovers an entry', async ({ page }) => {
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Entry name/).fill('The Moonlit Scribe');
  await dialog.getByLabel('Short description').fill('A keeper of unwritten stories.');
  await dialog.getByLabel(/Story & notes/).fill('**The first telling.**');
  await dialog.getByRole('button', { name: 'Create entry' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'The Moonlit Scribe' })).toBeVisible();
  await expect(dialog.locator('.detail-body strong')).toHaveText('The first telling.');
  await dialog.getByRole('tab', { name: 'Overview' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('tab', { name: /Revision history/ })).toBeFocused();
  await expect(dialog.getByRole('tabpanel', { name: /Revision history/ })).toBeVisible();
  await page.keyboard.press('Home');
  await expect(dialog.getByRole('tab', { name: 'Overview' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Edit entry' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Entry name/).fill('The Starlit Scribe');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'The Starlit Scribe' })).toBeVisible();
  await dialog.getByRole('tab', { name: /Revision history/ }).click();
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'The Moonlit Scribe' })).toBeVisible();
  await dialog.getByRole('tab', { name: 'Overview' }).click();
  await dialog.getByRole('button', { name: 'Connect', exact: false }).first().click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Relationship', { exact: true }).fill('knows');
  await dialog.getByLabel('Connected entry').selectOption({ label: 'Elowen Veyr · Character' });
  await dialog.getByRole('button', { name: 'Add connection' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByText('knows', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Archive entry' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const archiveRow = page.locator('.archived-list > div').filter({ hasText: 'The Moonlit Scribe' });
  await expect(archiveRow).toBeVisible();
  await archiveRow.getByRole('button', { name: 'Restore' }).click();
  await expect(archiveRow).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  await expect(page.locator('.entry-card-main').filter({ hasText: 'The Moonlit Scribe' })).toBeVisible();
});

test('creates a collection and event and exports a restorable backup', async ({ page }) => {
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await page.getByRole('button', { name: 'New collection' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Collection name').fill('Moonlit records');
  await dialog.getByLabel('Description').fill('A collection of mysteries.');
  await dialog.getByLabel(/Elowen Veyr/).check();
  await dialog.getByRole('button', { name: 'Save collection' }).click();
  await expect(page.getByRole('heading', { name: 'Moonlit records' })).toBeVisible();
  await page.getByRole('button', { name: 'Timeline', exact: false }).first().click();
  await page.getByRole('button', { name: 'New event' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Entry name/).fill('The Long Night');
  await dialog.getByLabel('Fictional date').fill('900 of the Third Age');
  await dialog.getByLabel(/Timeline order/).fill('900');
  await dialog.getByRole('button', { name: 'Create entry' }).click();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.getByText('The Long Night')).toBeVisible();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('.settings-actions').getByRole('button', { name: 'Export JSON backup' }).click();
  const file = await downloadPromise;
  expect(file.suggestedFilename()).toBe('mythos-codex-backup.json');
  const path = await file.path();
  expect(path).not.toBeNull();
  await page.locator('input[type=file][accept="application/json,.json"]').setInputFiles(path!);
  dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/11 entries/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Replace and restore' }).click();
  await expect(page.getByText('11 entries in this world')).toBeVisible();
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Moonlit records' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete collection' }).click();
  await expect(page.getByRole('heading', { name: 'Moonlit records' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Characters', exact: false }).first().click();
  await expect(page.locator('.entry-card-main').filter({ hasText: 'Elowen Veyr' })).toBeVisible();
});

test('keeps mobile navigation and layout usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const menu = page.getByRole('button', { name: 'Open navigation' });
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'Close navigation' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toBeFocused();
  await menu.click();
  await page.getByRole('button', { name: 'Characters', exact: false }).first().click();
  await expect(page.getByRole('heading', { name: /Characters/ })).toBeVisible();
  await expect(page.locator('.entry-card-main').filter({ hasText: 'Elowen Veyr' })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  expect(await page.getByRole('dialog').evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(
    true,
  );
});

test('does not overwrite another tab’s newer archive', async ({ page, context }) => {
  const other = await context.newPage();
  other.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(other);
  await other.getByRole('button', { name: 'New entry', exact: true }).first().click();
  await other
    .getByRole('dialog')
    .getByLabel(/Entry name/)
    .fill('Written in another tab');
  await other.getByRole('dialog').getByRole('button', { name: 'Create entry' }).click();
  await expect(page.getByRole('alert')).toContainText('changed in another tab');
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  await page
    .getByRole('dialog')
    .getByLabel(/Entry name/)
    .fill('Unsaved in this tab');
  await page.getByRole('dialog').getByRole('button', { name: 'Create entry' }).click();
  const stored = await other.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'));
  expect(stored).toContain('Written in another tab');
  expect(stored).not.toContain('Unsaved in this tab');
  await other.close();
});

test('warns before discarding an unsaved entry', async ({ page }) => {
  page.removeAllListeners('dialog');
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('A fragile idea');
  page.once('dialog', (dialog) => dialog.dismiss());
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toBeVisible();
  await expect(editor.getByLabel(/Entry name/)).toHaveValue('A fragile idea');
  page.once('dialog', (dialog) => dialog.accept());
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toHaveCount(0);
});

test('preserves corrupt browser data for recovery', async ({ page }) => {
  const original = '{broken backup';
  await page.evaluate((value) => localStorage.setItem('mythos-codex.workspace.v1', value), original);
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('has not been overwritten');
  expect(await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'))).toBe(original);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download recovery' }).click();
  expect((await downloadPromise).suggestedFilename()).toBe('mythos-recovery.txt');
});

test('paginates large lists and filters favorites', async ({ page }) => {
  await page.evaluate(() => {
    const key = 'mythos-codex.workspace.v1';
    const archive = JSON.parse(localStorage.getItem(key)!);
    for (let index = 0; index < 35; index++) {
      const id = `bulk-${index}`;
      archive.entries.push({
        ...archive.entries[0],
        id,
        title: `Chronicle ${index}`,
        image: '',
        favorite: false,
        revisions: [],
      });
      archive.relationships.push({
        id: `bulk-link-${index}`,
        sourceId: id,
        targetId: 'el-01',
        type: 'knows',
      });
    }
    localStorage.setItem(key, JSON.stringify(archive));
  });
  await page.reload();
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  await expect(page.locator('.entry-card-main')).toHaveCount(24);
  await expect(page.locator('.pagination')).toContainText('Page 1 of 2');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.locator('.entry-card-main')).toHaveCount(21);
  await page.getByRole('button', { name: 'Favorites', exact: true }).click();
  await expect(page.locator('.entry-card-main')).toHaveCount(3);
  await page.getByRole('button', { name: 'Relationship Web', exact: true }).click();
  await expect(page.locator('.all-links > div')).toHaveCount(30);
  await page.locator('.pagination').getByRole('button', { name: 'Next' }).click();
  await expect(page.locator('.all-links > div')).toHaveCount(14);
});

test('offers a keyboard skip link without changing the current page', async ({ page }) => {
  await page.goto('/#characters');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await skip.click();
  await expect(page.locator('main')).toBeFocused();
  await expect(page).toHaveURL(/#characters$/);
});

test('does not fetch embedded images from Markdown', async ({ page }) => {
  let requests = 0;
  await page.route('https://tracker.example.invalid/**', async (route) => {
    requests += 1;
    await route.abort();
  });
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('A private note');
  await editor
    .getByLabel(/Story & notes/)
    .fill('![tracking pixel](https://tracker.example.invalid/pixel.png)');
  await editor.getByRole('button', { name: 'Create entry' }).click();
  await expect(page.locator('.detail-body')).toContainText('[Image omitted: tracking pixel]');
  expect(requests).toBe(0);
});

test('can open a large backup and preserves it for export when storage is full', async ({ page }) => {
  test.setTimeout(60_000);
  const backup = await page.evaluate(() => JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!));
  const longNotes = 'a'.repeat(50_000);
  for (let index = 0; index < 205; index++) {
    backup.entries.push({
      ...backup.entries[0],
      id: `large-${index}`,
      title: `Large entry ${index}`,
      body: longNotes,
      image: '',
      revisions: [],
    });
  }
  const buffer = Buffer.from(JSON.stringify(backup));
  expect(buffer.byteLength).toBeGreaterThan(10_000_000);
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'mythos-codex.workspace.v1' && value.length > 5_000_000)
        throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page
    .locator('input[type=file][accept="application/json,.json"]')
    .setInputFiles({ name: 'large-backup.json', mimeType: 'application/json', buffer });
  await expect(page.getByRole('dialog').getByText(/215 entries/)).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Replace and restore' }).click();
  await expect(page.getByRole('alert')).toContainText('Could not save to browser storage');
  await expect(page.getByText('215 entries in this world')).toBeVisible();
  const stillStored = await page.evaluate(
    () => JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!).entries.length,
  );
  expect(stillStored).toBe(10);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON backup' }).click();
  const exportedPath = await (await downloadPromise).path();
  expect(JSON.parse(await readFile(exportedPath!, 'utf8')).entries).toHaveLength(215);
});

test('prevents creating an entry that the backup format cannot restore', async ({ page }) => {
  test.setTimeout(60_000);
  await page.evaluate(() => {
    const key = 'mythos-codex.workspace.v1';
    const archive = JSON.parse(localStorage.getItem(key)!);
    for (let index = archive.entries.length; index < 5000; index++) {
      archive.entries.push({
        ...archive.entries[0],
        id: `limit-${index}`,
        title: `Entry ${index}`,
        summary: '',
        body: '',
        tags: [],
        image: '',
        revisions: [],
      });
    }
    localStorage.setItem(key, JSON.stringify(archive));
  });
  await page.reload();
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('One too many');
  await editor.getByRole('button', { name: 'Create entry' }).click();
  await expect(editor.getByRole('alert')).toContainText('5,000-entry limit');
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!).entries.length),
  ).toBe(5000);
});

test('validates local cover images and keeps them in backups', async ({ page }) => {
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('The illustrated record');
  const file = editor.getByLabel('Upload cover image');
  await file.setInputFiles({ name: 'too-large.png', mimeType: 'image/png', buffer: Buffer.alloc(1_000_001) });
  await expect(editor.getByRole('alert')).toContainText('1 MB or less');
  await file.setInputFiles({
    name: 'not-a-png.png',
    mimeType: 'image/png',
    buffer: Buffer.from('<svg></svg>'),
  });
  await expect(editor.getByRole('alert')).toContainText('contents do not match');
  const pixel = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xf1QAAAAASUVORK5CYII=',
    'base64',
  );
  await file.setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: pixel });
  await expect(editor.getByRole('button', { name: 'Create entry' })).toBeEnabled();
  await editor.getByRole('button', { name: 'Create entry' }).click();
  await expect(page.getByRole('dialog').locator('.detail-cover img')).toHaveAttribute(
    'src',
    /^data:image\/png;base64,/,
  );
  const entry = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!).entries.find(
      (item: { title: string }) => item.title === 'The illustrated record',
    ),
  );
  expect(entry.image).toBe(`data:image/png;base64,${pixel.toString('base64')}`);
  await page.getByRole('button', { name: 'Close dialog' }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON backup' }).click();
  const exportedPath = await (await downloadPromise).path();
  const exported = JSON.parse(await readFile(exportedPath!, 'utf8'));
  expect(
    exported.entries.find((item: { title: string }) => item.title === 'The illustrated record').image,
  ).toBe(entry.image);
});
