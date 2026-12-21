import { openLocalArchive } from './helpers';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { strFromU8, unzipSync } from 'fflate';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page);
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
  const panned = await graph.getAttribute('viewBox');
  expect(panned).not.toBe(zoomed);
  const svgPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export diagram SVG' }).click();
  const image = await svgPromise;
  expect(image.suggestedFilename()).toBe('mythos-relationship-web.svg');
  const svg = await readFile((await image.path())!, 'utf8');
  const parsed = await page.evaluate((source) => {
    const document = new DOMParser().parseFromString(source, 'image/svg+xml');
    return {
      errors: document.querySelectorAll('parsererror').length,
      viewBox: document.documentElement.getAttribute('viewBox'),
      titles: [...document.querySelectorAll('g > title')].map((title) => title.textContent),
      activeContent: document.querySelectorAll('script, foreignObject, iframe, image, a').length,
      lines: document.querySelectorAll('line').length,
    };
  }, svg);
  expect(parsed.errors).toBe(0);
  expect(parsed.viewBox).toBe(panned);
  expect(parsed.titles).toContain('Kael Ashborne');
  expect(parsed.activeContent).toBe(0);
  expect(parsed.lines).toBe(1);
  await page.getByRole('button', { name: 'Reset view' }).click();
  expect(await graph.getAttribute('viewBox')).toBe(initial);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export graph data' }).click();
  const download = await downloadPromise;
  const exported = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(exported.relationships).toHaveLength(1);
  expect(exported.relationships[0].type).toBe('guardian of');
});

test('the graph image export is keyboard accessible on a narrow light-palette screen', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: /Parchment/ }).click();
  await page.getByRole('button', { name: 'Relationship Web', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 800 });
  const button = page.getByRole('button', { name: 'Export diagram SVG' });
  await button.focus();
  const downloaded = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  expect((await downloaded).suggestedFilename()).toBe('mythos-relationship-web.svg');
  await expect(page.getByText('The SVG uses a fixed dark palette', { exact: false })).toBeVisible();
  const legend = page.locator('.graph-type-key');
  await legend.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(legend.getByRole('listitem')).toHaveCount(9);
  await expect(legend).toContainText('Custom types');
  await expect(
    page.locator('.relationship-graph').getByRole('button', { name: /Elowen Veyr · Character/ }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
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

test('reuses custom type names and field labels without copying private values', async ({ page }) => {
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  let editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('The Sky Ark');
  await editor.getByLabel('Entry type').selectOption('Custom');
  await editor.getByLabel(/Custom type name/).fill('Vehicle');
  await editor.getByText('Structured details').click();
  await editor.getByRole('button', { name: 'Add detail' }).click();
  await editor.getByLabel('Detail 1 name').fill('Crew');
  await editor.getByLabel('Detail 1 value').fill('Secret crew');
  await editor.getByRole('button', { name: 'Create entry' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('The Cloud Cutter');
  await editor.getByLabel('Entry type').selectOption('Custom');
  const customName = editor.getByLabel(/Custom type name/);
  const listId = await customName.getAttribute('list');
  expect(listId).toBeTruthy();
  await expect(editor.locator('datalist').locator('option[value="Vehicle"]')).toHaveCount(1);
  await customName.fill('Vehicle');
  await editor.getByText('Structured details').click();
  await editor.getByRole('button', { name: 'Use fields from other Vehicle entries' }).click();
  await expect(editor.getByLabel('Detail 1 name')).toHaveValue('Crew');
  await expect(editor.getByLabel('Detail 1 value')).toHaveValue('');
  await editor.getByRole('button', { name: 'Create entry' }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'The Cloud Cutter' })).toBeVisible();
});

test('exports filtered CSV and a navigable, accessible HTML reading copy', async ({ page, browser }) => {
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  await page.getByLabel('Filter by entry type').selectOption('Character');
  await page.getByLabel('Search All entries').fill('Elowen');
  const csvPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export filtered CSV' }).click();
  const csv = await csvPromise;
  expect(csv.suggestedFilename()).toBe('mythos-codex-entries.csv');
  const csvContents = await readFile((await csv.path())!, 'utf8');
  expect(csvContents).toContain('Elowen Veyr');
  expect(csvContents).not.toContain('The Astral Compass');
  expect(csvContents).toContain('Structured details (JSON)');

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const htmlPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export readable HTML' }).click();
  const html = await htmlPromise;
  expect(html.suggestedFilename()).toBe('mythos-codex-archive.html');
  const htmlContents = await readFile((await html.path())!, 'utf8');
  expect(htmlContents).toContain('<h1>The Aetherian Chronicles</h1>');
  expect(htmlContents).toContain('Elowen Veyr');
  expect(htmlContents).toContain("default-src 'none'");
  expect(htmlContents).toContain('Notes (Markdown source)');

  // Axe needs to inject its scanner, so use a separate context which bypasses
  // the exported document's otherwise restrictive CSP for this audit only.
  const auditContext = await browser.newContext({ bypassCSP: true });
  try {
    const reader = await auditContext.newPage();
    await reader.setContent(htmlContents);
    await expect(reader.getByRole('heading', { level: 1 })).toHaveText('The Aetherian Chronicles');
    await reader
      .getByRole('navigation', { name: 'Entry contents' })
      .getByRole('link', { name: /Elowen/ })
      .click();
    await expect(reader.locator('#entry-1 h2')).toHaveText('Elowen Veyr');
    const results = await new AxeBuilder({ page: reader })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
    ).toEqual([]);
  } finally {
    await auditContext.close();
  }
});

test('CSV exports all matching entries, not just the current page', async ({ page }) => {
  const archiveKey = 'mythos-codex.workspace.v1';
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), archiveKey)).not.toBeNull();
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    const template = archive.entries[0];
    archive.entries.push(
      ...Array.from({ length: 30 }, (_, index) => ({
        ...template,
        id: `csv-entry-${index}`,
        title: `CSV view ${String(index + 1).padStart(2, '0')}`,
        summary: '',
        body: '',
        tags: ['csv-fixture'],
        aliases: [],
        revisions: [],
      })),
    );
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  await page.getByLabel('Filter by tag').selectOption('csv-fixture');
  await expect(page.locator('.entry-card-main')).toHaveCount(24);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export filtered CSV' }).click();
  const csv = await readFile((await (await downloadPromise).path())!, 'utf8');
  expect(csv.match(/"CSV view /g)).toHaveLength(30);
  expect(csv).toContain('"CSV view 01"');
  expect(csv).toContain('"CSV view 30"');
  expect(csv).not.toContain('Elowen Veyr');
});

test('the HTML reading copy escapes active content and enforces its CSP', async ({ page, context }) => {
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('<img src=x onerror=alert(1)>');
  await editor
    .getByLabel(/Story & notes/)
    .fill('<script>window.attacked = true</script>\n<img src="https://tracker.invalid/x">');
  await editor.getByRole('button', { name: 'Create entry' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export readable HTML' }).click();
  const html = await readFile((await (await downloadPromise).path())!, 'utf8');

  const reader = await context.newPage();
  const externalRequests: string[] = [];
  reader.on('request', (request) => {
    if (request.url().includes('tracker.invalid')) externalRequests.push(request.url());
  });
  await reader.setContent(html);
  await expect(
    reader.getByRole('heading', { name: '<img src=x onerror=alert(1)>', exact: true }),
  ).toBeVisible();
  await expect(reader.locator('script')).toHaveCount(0);
  await expect(reader.locator('img[src^="https:"]')).toHaveCount(0);
  await reader.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.attacked = true';
    document.body.append(script);
  });
  expect(await reader.evaluate(() => (window as unknown as { attacked?: boolean }).attacked)).toBeUndefined();
  expect(externalRequests).toEqual([]);
  await reader.close();
});
