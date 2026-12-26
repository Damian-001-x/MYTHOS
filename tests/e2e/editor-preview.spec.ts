import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createSampleWorkspace, snapshotEntry } from '../../src/lib/archive';
import { openLocalArchive } from './helpers';

const archiveKey = 'mythos-codex.workspace.v1';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
});

test('previews unsaved Markdown locally with inert links and no embedded image requests', async ({
  page,
}) => {
  let externalRequests = 0;
  await page.route('https://preview-only.example/**', async (route) => {
    externalRequests += 1;
    await route.abort();
  });
  await openLocalArchive(page);
  const before = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey);
  const target = before.entries.find((entry: { title: string }) => entry.title === 'Elowen Veyr');
  expect(target).toBeTruthy();

  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  let editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('A previewed entry');
  const notes = editor.getByLabel(/Story & notes/);
  const markdown = [
    '## A live preview',
    '',
    'A **bright** idea.',
    '',
    '| Role | Years |',
    '| :--- | ---: |',
    '| Keeper | 42 |',
    '',
    '- [x] Remember the oath',
    '',
    `[Old title](#entry:${encodeURIComponent(target.id)}) and [Gone](#entry:missing).`,
    '',
    '[External site](https://preview-only.example/link) and https://preview-only.example/bare',
    '',
    '[Unsafe link](javascript:alert(1))',
    '',
    '![tracking pixel](https://preview-only.example/image.png)',
    '',
    '<img src="https://preview-only.example/raw.png">',
  ].join('\n');
  await notes.fill(markdown);
  await editor.getByText('Preview notes', { exact: true }).click();
  const preview = editor.getByRole('region', { name: 'Notes preview' });
  await expect(preview.getByRole('heading', { name: 'A live preview' })).toBeVisible();
  await expect(preview.locator('strong')).toHaveText('bright');
  await expect(preview.getByRole('table').getByRole('columnheader', { name: 'Role' })).toBeVisible();
  await expect(preview.getByRole('cell', { name: 'Keeper' })).toBeVisible();
  await expect(preview.getByRole('checkbox')).toBeChecked();
  await expect(preview.getByRole('checkbox')).toBeDisabled();
  await expect(preview.getByText('Elowen Veyr', { exact: true })).toBeVisible();
  await expect(preview.getByText('Gone (missing entry)')).toBeVisible();
  await expect(preview.getByText('[Image omitted: tracking pixel]')).toBeVisible();
  await expect(preview.getByText('External site', { exact: true })).toBeVisible();
  await expect(preview.locator('a, button, img, iframe, script')).toHaveCount(0);
  expect(externalRequests).toBe(0);

  await notes.fill(`${markdown}\n\nA later thought.`);
  await expect(preview.getByText('A later thought.')).toBeVisible();
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey)).toEqual(before);

  await editor.getByRole('button', { name: 'Create entry' }).click();
  const detail = page.getByRole('dialog');
  await expect(detail.getByRole('heading', { name: 'A previewed entry' })).toBeVisible();
  await expect(detail.locator('.detail-body strong')).toHaveText('bright');
  await expect(detail.getByRole('table').getByRole('cell', { name: '42' })).toBeVisible();
  await expect(detail.getByRole('link', { name: 'External site' })).toHaveAttribute(
    'href',
    'https://preview-only.example/link',
  );
  await expect(detail.locator('.detail-body img')).toHaveCount(0);
  await expect(detail.locator('.detail-body a[href^="javascript:"]')).toHaveCount(0);
  expect(externalRequests).toBe(0);
  await detail.getByRole('button', { name: 'Elowen Veyr', exact: true }).click();
  editor = page.getByRole('dialog');
  await expect(editor.getByRole('heading', { name: 'Elowen Veyr' })).toBeVisible();
});

test('keeps formatting and mentions within the notes limit without losing text', async ({ page }) => {
  await openLocalArchive(page);
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  const notes = editor.getByLabel(/Story & notes/);
  const full = 'a'.repeat(50_000);
  await notes.fill(full);
  await notes.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(50_000, 50_000));
  await editor.getByRole('button', { name: 'Bold', exact: true }).click();
  await expect(editor.getByRole('alert')).toContainText('at most 50,000 characters');
  await expect(notes).toHaveValue(full);
  await expect(notes).toBeFocused();
  await editor.getByRole('button', { name: 'Insert Markdown table' }).click();
  await expect(editor.getByRole('alert')).toContainText('at most 50,000 characters');
  await expect(notes).toHaveValue(full);
  await editor.getByRole('button', { name: 'Insert note callout' }).click();
  await expect(editor.getByRole('alert')).toContainText('at most 50,000 characters');
  await expect(notes).toHaveValue(full);
  await editor.getByRole('button', { name: 'Insert spoiler section' }).click();
  await expect(editor.getByRole('alert')).toContainText('at most 50,000 characters');
  await expect(notes).toHaveValue(full);

  await notes.fill('hello world');
  await expect(editor.getByRole('alert')).toHaveCount(0);
  await notes.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(0, 5));
  await editor.getByRole('button', { name: 'Bold', exact: true }).click();
  await expect(notes).toHaveValue('**hello** world');
  await expect(notes).toBeFocused();
  expect(
    await notes.evaluate((element: HTMLTextAreaElement) => [element.selectionStart, element.selectionEnd]),
  ).toEqual([2, 7]);

  await notes.fill('Before\nAfter');
  await notes.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(0, 7));
  await editor.getByRole('button', { name: 'Insert Markdown table' }).click();
  await expect(notes).toHaveValue('Before\n\n| Heading | Heading |\n| --- | --- |\n| Cell | Cell |\n\nAfter');
  await expect(notes).toBeFocused();
  await editor.getByText('Preview notes', { exact: true }).click();
  await expect(editor.getByRole('region', { name: 'Notes preview' }).getByRole('table')).toBeVisible();
  await editor.getByText('Preview notes', { exact: true }).click();

  const almostFull = 'b'.repeat(49_999);
  await notes.fill(almostFull);
  await editor.getByLabel('Insert entry mention').selectOption({ label: 'Elowen Veyr · Character' });
  await notes.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(49_999, 49_999));
  await editor.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(editor.getByRole('alert')).toContainText('at most 50,000 characters');
  await expect(notes).toHaveValue(almostFull);
});

test('keeps the preview usable by keyboard and readable on a narrow light-palette screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openLocalArchive(page, '/#settings');
  await page.getByRole('button', { name: /Parchment/ }).click();
  await page.evaluate(() => {
    window.location.hash = 'overview';
  });
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  await editor
    .getByLabel(/Story & notes/)
    .fill(
      '# A heading\n\nSome **important** notes.\n\n> A quotation\n\n- [x] Keep watch\n\n| Name | Value |\n| --- | --- |\n| A | B |',
    );
  const toggle = editor.getByText('Preview notes', { exact: true });
  await toggle.focus();
  await page.keyboard.press('Enter');
  const preview = editor.getByRole('region', { name: 'Notes preview' });
  await expect(preview.getByRole('heading', { name: 'A heading' })).toBeVisible();
  await expect(preview.locator('strong')).toHaveText('important');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await editor.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(preview).toHaveCount(0);
});

test('renders Markdown tables safely in a mobile shared snapshot', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const sample = createSampleWorkspace().entries[0];
  const snapshot = snapshotEntry(sample);
  snapshot.body = [
    '| Chronicle | A very long heading for a narrow shared page |',
    '| --- | --- |',
    '| One | The beginning |',
    '',
    '[Unsafe](javascript:alert(1))',
    '',
    '![hidden image](https://preview-only.example/shared.png)',
  ].join('\n');
  let imageRequests = 0;
  await page.route('https://preview-only.example/**', async (route) => {
    imageRequests += 1;
    await route.abort();
  });
  await page.route('**/rest/v1/rpc/mythos_read_share', async (route) => {
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': '*',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers,
      body: JSON.stringify({ name: 'A shared world', entries: [{ ...snapshot, id: sample.id, image: '' }] }),
    });
  });
  await page.goto('/#share/11111111-1111-4111-8111-111111111111');
  await expect(page.getByRole('heading', { name: 'A shared world' })).toBeVisible();
  const tableRegion = page.getByRole('region', { name: 'Markdown table' });
  await expect(tableRegion.getByRole('cell', { name: 'The beginning' })).toBeVisible();
  await expect(tableRegion).toHaveAttribute('tabindex', '0');
  await expect(page.locator('.shared-markdown img')).toHaveCount(0);
  await expect(page.locator('.shared-markdown a[href^="javascript:"]')).toHaveCount(0);
  expect(imageRequests).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
});
