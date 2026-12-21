import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createSampleWorkspace, snapshotEntry } from '../../src/lib/archive';
import { openLocalArchive } from './helpers';

const archiveKey = 'mythos-codex.workspace.v1';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
});

test('wraps selected text, previews and saves callouts and a keyboard-accessible spoiler', async ({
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
  await editor.getByLabel(/Entry name/).fill('The sealed chronicle');
  const notes = editor.getByLabel(/Story & notes/);
  const selected = 'First line\nSecond **bold**';
  await notes.fill(`Before\n${selected}\nAfter`);
  await notes.evaluate(
    (element: HTMLTextAreaElement, length: number) => element.setSelectionRange(7, 7 + length),
    selected.length,
  );
  await editor.getByRole('button', { name: 'Insert note callout' }).click();
  const withNote = 'Before\n\n> [!NOTE]\n> First line\n> Second **bold**\n\nAfter';
  await expect(notes).toHaveValue(withNote);
  await expect(notes).toBeFocused();
  await notes.evaluate((element: HTMLTextAreaElement) =>
    element.setSelectionRange(element.value.length, element.value.length),
  );
  await editor.getByRole('button', { name: 'Insert spoiler section' }).click();
  const markdown = `${withNote}\n\n> [!SPOILER]\n> Write a spoiler here.`;
  await expect(notes).toHaveValue(markdown);
  await expect(notes).toBeFocused();
  const selectedPlaceholder = await notes.evaluate((element: HTMLTextAreaElement) =>
    element.value.slice(element.selectionStart, element.selectionEnd),
  );
  expect(selectedPlaceholder).toBe('Write a spoiler here.');
  await expect(editor.getByText('Spoilers only hide text visually', { exact: false })).toBeVisible();
  await editor.getByText('Callout and spoiler syntax').focus();
  await page.keyboard.press('Enter');
  await expect(editor.getByText('Replace NOTE with TIP', { exact: false })).toBeVisible();
  await editor.getByText('Preview notes', { exact: true }).click();
  const preview = editor.getByRole('region', { name: 'Notes preview' });
  const note = preview.getByRole('note');
  await expect(note).toContainText('First line');
  await expect(note.locator('strong')).toHaveText('bold');
  const spoiler = preview.locator('details.markdown-spoiler');
  await expect(spoiler).not.toHaveAttribute('open', '');
  await expect(spoiler.getByText('Write a spoiler here.')).toBeHidden();
  await spoiler.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(spoiler.getByText('Write a spoiler here.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await editor.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  await editor.getByRole('button', { name: 'Create entry' }).click();
  const detail = page.getByRole('dialog');
  await expect(detail.getByRole('note')).toContainText('Second');
  const savedSpoiler = detail.locator('details.markdown-spoiler');
  await expect(savedSpoiler.getByText('Write a spoiler here.')).toBeHidden();
  await savedSpoiler.locator('summary').click();
  await expect(savedSpoiler.getByText('Write a spoiler here.')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate((key) => {
        const saved = JSON.parse(localStorage.getItem(key)!).entries.find(
          (entry: { title: string }) => entry.title === 'The sealed chronicle',
        );
        return saved?.body;
      }, archiveKey),
    )
    .toBe(markdown);
});

test('previews and shares spoiler content without executing HTML or fetching images', async ({ page }) => {
  let externalRequests = 0;
  await page.route('https://preview-only.example/**', async (route) => {
    externalRequests += 1;
    await route.abort();
  });
  await openLocalArchive(page);
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  const source = [
    '> [!SPOILER]',
    '> A **hidden** passage and [a link](https://preview-only.example/link).',
    '> ![tracking](https://preview-only.example/pixel.png)',
    '> <img src="https://preview-only.example/raw.png">',
    '> [unsafe](javascript:alert(1))',
    '',
    '> [!UNKNOWN]',
    '> An ordinary quote.',
  ].join('\n');
  await editor.getByLabel(/Story & notes/).fill(source);
  await editor.getByText('Preview notes', { exact: true }).click();
  const preview = editor.getByRole('region', { name: 'Notes preview' });
  const spoiler = preview.locator('details.markdown-spoiler');
  await spoiler.locator('summary').click();
  await expect(spoiler.getByText('hidden', { exact: true })).toBeVisible();
  await expect(spoiler.getByText('[Image omitted: tracking]')).toBeVisible();
  await expect(spoiler.locator('a, button, img, iframe, script')).toHaveCount(0);
  await expect(preview.locator('blockquote')).toContainText('[!UNKNOWN]');
  expect(externalRequests).toBe(0);

  const sample = createSampleWorkspace().entries[0];
  const snapshot = snapshotEntry(sample);
  snapshot.body = source;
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
  const shared = page.locator('.shared-markdown');
  const sharedSpoiler = shared.locator('details.markdown-spoiler');
  await expect(sharedSpoiler.getByText('hidden', { exact: true })).toBeHidden();
  await sharedSpoiler.locator('summary').click();
  await expect(sharedSpoiler.getByText('hidden', { exact: true })).toBeVisible();
  await expect(sharedSpoiler.getByRole('link', { name: 'a link' })).toHaveAttribute(
    'rel',
    'noopener noreferrer nofollow',
  );
  await expect(sharedSpoiler.locator('a[href^="javascript:"], img, iframe, script')).toHaveCount(0);
  expect(externalRequests).toBe(0);
});
