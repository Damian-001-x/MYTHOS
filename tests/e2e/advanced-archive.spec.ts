import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('/');
});

test('supports custom types, aliases, structured fields, and rename-stable mentions', async ({ page }) => {
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Entry name/).fill('The Silver Regent');
  await dialog.getByLabel('Entry type').selectOption('Custom');
  await dialog.getByLabel(/Custom type name/).fill('Deity');
  await dialog.getByLabel(/Aliases/).fill('Moon Warden, Silver One');
  await dialog.getByLabel(/Story & notes/).fill('Their trusted keeper is ');
  await dialog.getByLabel('Insert entry mention').selectOption({ label: 'Elowen Veyr · Character' });
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  await dialog.getByText('Structured details').click();
  await dialog.getByRole('button', { name: 'Add detail' }).click();
  await dialog.getByLabel('Detail 1 name').fill('Domain');
  await dialog.getByLabel('Detail 1 value').fill('The silver moon');
  await dialog.getByRole('button', { name: 'Create entry' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByText('DEITY · CODEX ENTRY')).toBeVisible();
  await expect(dialog.getByText('Moon Warden, Silver One')).toBeVisible();
  await expect(dialog.getByText('The silver moon')).toBeVisible();
  await dialog.getByRole('button', { name: 'Elowen Veyr', exact: true }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Elowen Veyr' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Edit entry' }).click();
  await page
    .getByRole('dialog')
    .getByLabel(/Entry name/)
    .fill('Elowen Starbound');
  await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: /Revision history/ }).click();
  await dialog.getByText('Compare with current').click();
  await expect(dialog.getByText('Elowen Veyr', { exact: true }).first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  await page.getByLabel('Search All entries').fill('Moon Warden');
  await page.locator('.entry-card-main').filter({ hasText: 'The Silver Regent' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Elowen Starbound', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Elowen Starbound', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Elowen Starbound' })).toBeVisible();
});

test('records fictional date ranges and filters the timeline without inventing an order', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Timeline', exact: false }).first().click();
  await page.getByRole('button', { name: 'New event' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Entry name/).fill('The Ember War');
  await dialog.getByLabel('Fictional date').fill('42');
  await dialog.getByLabel('End date').fill('47');
  await dialog.getByLabel('Date precision').selectOption('Range');
  await dialog.getByRole('textbox', { name: 'Era optional' }).fill('The Ashen Age');
  await dialog.getByLabel('Calendar').fill('Royal reckoning');
  await dialog.getByLabel(/Timeline order/).fill('42');
  await dialog.getByLabel(/Tags/).fill('war');
  await dialog.getByRole('button', { name: 'Create entry' }).click();
  await expect(
    page.getByRole('dialog').getByText(/42 — 47 · Range · The Ashen Age · Royal reckoning/),
  ).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('combobox', { name: 'Era', exact: true }).selectOption('The Ashen Age');
  await page.getByRole('combobox', { name: 'Calendar', exact: true }).selectOption('Royal reckoning');
  await page.getByRole('combobox', { name: 'Tag', exact: true }).selectOption('war');
  await expect(page.locator('.timeline-event')).toHaveCount(1);
  await expect(page.locator('.timeline-event')).toContainText('The Ember War');
  await page.getByRole('combobox', { name: 'Order', exact: true }).selectOption('Reverse chronological');
  await expect(page.locator('.timeline-event')).toContainText('42 — 47');
});

test('previews Markdown import and exports separate Markdown files with media', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Choose a Markdown file').setInputFiles({
    name: 'lore.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# The Silent Library\n\nA **forgotten** place.'),
  });
  const editor = page.getByRole('dialog');
  await expect(editor.getByLabel(/Entry name/)).toHaveValue('The Silent Library');
  await expect(editor.getByLabel('Entry type')).toHaveValue('Lore');
  await expect(editor.getByLabel(/Story & notes/)).toHaveValue('A **forgotten** place.');
  await editor.getByRole('button', { name: 'Create entry' }).click();
  await expect(page.getByRole('dialog').locator('.detail-body strong')).toHaveText('forgotten');
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Markdown ZIP' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('mythos-codex-markdown.zip');
  const file = await download.path();
  const contents = unzipSync(new Uint8Array(await readFile(file!)));
  const imported = Object.keys(contents).find((name) => name.endsWith('-The-Silent-Library.md'));
  expect(imported).toBeTruthy();
  expect(strFromU8(contents[imported!])).toContain('A **forgotten** place.');
  expect(Object.keys(contents).some((name) => name.startsWith('media/'))).toBe(true);
  expect(strFromU8(contents['README.md'])).toContain('complete restorable backup');
});

test('filters, focuses, navigates, and exports the relationship web', async ({ page }) => {
  await page.getByRole('button', { name: 'Relationship Web', exact: true }).click();
  await page.getByRole('combobox', { name: 'Relationship type' }).selectOption('guardian of');
  await expect(page.locator('.all-links > div')).toHaveCount(1);
  await expect(page.locator('.all-links')).toContainText('guardian of');
  await page.getByRole('textbox', { name: 'Find an entry' }).fill('Kael');
  await page.getByRole('combobox', { name: 'Focus entry' }).selectOption({ label: 'Kael Ashborne' });
  await expect(page.locator('.graph-inspector h2')).toHaveText('Kael Ashborne');
  const graph = page.locator('.relationship-graph');
  const initial = await graph.getAttribute('viewBox');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  expect(await graph.getAttribute('viewBox')).not.toBe(initial);
  const zoomed = await graph.getAttribute('viewBox');
  await page.getByRole('button', { name: 'Pan graph right' }).click();
  expect(await graph.getAttribute('viewBox')).not.toBe(zoomed);
  await page.getByRole('button', { name: 'Reset view' }).click();
  expect(await graph.getAttribute('viewBox')).toBe(initial);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export graph data' }).click();
  const download = await downloadPromise;
  const exported = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(exported.relationships).toHaveLength(1);
  expect(exported.relationships[0].type).toBe('guardian of');
});

test('filters the archive by entry type and tag and clears combined filters', async ({ page }) => {
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  await page.getByLabel('Filter by entry type').selectOption('Character');
  await page.getByLabel('Filter by tag').selectOption('Starbound');
  await expect(page.locator('.entry-card-main')).toHaveCount(1);
  await expect(page.locator('.entry-card-main').first()).toContainText('Elowen Veyr');
  await page.getByLabel('Filter by canon status').selectOption('Disputed');
  await expect(page.getByText('No entries found')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.locator('.entry-card-main')).toHaveCount(10);
});
