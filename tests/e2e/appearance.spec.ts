import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createSampleWorkspace, snapshotEntry } from '../../src/lib/archive';
import { APPEARANCE_PRESETS, APPEARANCE_STORAGE_KEY, DEFAULT_APPEARANCE } from '../../src/lib/appearance';
import { openLocalArchive } from './helpers';

const WORKSPACE_KEY = 'mythos-codex.workspace.v1';

async function openSettings(page: Page) {
  await openLocalArchive(page, '/#settings');
  await expect(page.getByRole('heading', { name: 'Archive settings' })).toBeVisible();
}

async function archiveData(page: Page) {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), WORKSPACE_KEY);
}

async function savedAppearance(page: Page) {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), APPEARANCE_STORAGE_KEY);
}

async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
}

test('customizes the archive live, persists after reload, warns about low contrast, and resets without touching archive data', async ({
  page,
}) => {
  await openSettings(page);
  const archive = await archiveData(page);
  await page.getByRole('button', { name: /Moonstone/ }).click();
  await expect(page.getByRole('button', { name: /Moonstone/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByText('Fine-tune your space').click();
  await page.getByLabel('Accent', { exact: true }).fill('#89caff');
  await page.getByLabel('Typography').selectOption('modern');
  await page.getByLabel('Layout density').selectOption('spacious');
  await page.getByLabel('Corner style').selectOption('rounded');
  await page.getByLabel('Content width').selectOption('focused');
  await page.getByLabel('Hero artwork').selectOption('ruins');
  await page.getByLabel('Motion style').selectOption('gentle');
  await page.getByLabel('Animation speed').selectOption('slow');
  await page.getByLabel('Ambient glow').uncheck();

  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-typeface', 'modern');
  await expect(root).toHaveAttribute('data-density', 'spacious');
  await expect(root).toHaveAttribute('data-corners', 'rounded');
  await expect(root).toHaveAttribute('data-content-width', 'focused');
  await expect(root).toHaveAttribute('data-motion', 'gentle');
  await expect(root).toHaveAttribute('data-motion-speed', 'slow');
  await expect(root).toHaveAttribute('data-glow', 'off');
  expect(await root.evaluate((element) => element.style.getPropertyValue('--appearance-accent'))).toBe(
    '#89caff',
  );
  expect(await root.evaluate((element) => element.style.getPropertyValue('--appearance-artwork'))).toContain(
    'realm-card.webp',
  );
  expect(await archiveData(page)).toEqual(archive);

  const saved = await savedAppearance(page);
  expect(saved).toMatchObject({
    colors: { ...APPEARANCE_PRESETS[1].colors, accent: '#89caff' },
    typeface: 'modern',
    density: 'spacious',
    corners: 'rounded',
    width: 'focused',
    artwork: 'ruins',
    motion: 'gentle',
    motionSpeed: 'slow',
    glow: false,
  });
  await page.reload();
  await expect(root).toHaveAttribute('data-typeface', 'modern');
  await expect(page.getByText('Custom palette in use')).toBeVisible();
  await page.getByText('Fine-tune your space').click();
  await expect(page.getByLabel('Animation speed')).toHaveValue('slow');
  await expect(page.getByLabel('Ambient glow')).not.toBeChecked();
  await page.getByLabel('Text', { exact: true }).fill('#201b2e');
  await expect(page.getByText(/This palette may be difficult to read/)).toBeVisible();
  await page.getByLabel('Text', { exact: true }).fill(APPEARANCE_PRESETS[1].colors.text);
  await expect(page.getByText(/This palette may be difficult to read/)).toBeHidden();
  await page.getByLabel('Accent', { exact: true }).fill(APPEARANCE_PRESETS[1].colors.surface);
  await expect(page.getByText(/This palette may be difficult to read/)).toBeVisible();

  await page.getByText('Advanced styles & portability').click();
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: 'Reset appearance' }).click();
  await expect(root).toHaveAttribute('data-typeface', 'modern');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Reset appearance' }).click();
  await expect(page.getByText('Default appearance restored.')).toBeVisible();
  expect(await savedAppearance(page)).toEqual(DEFAULT_APPEARANCE);
  expect(await archiveData(page)).toEqual(archive);
});

test('synchronizes appearance across tabs, ignores invalid changes, and keeps archive data separate', async ({
  page,
  context,
}) => {
  await openSettings(page);
  const archive = await archiveData(page);
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByRole('button', { name: 'Continue with a local archive' })).toBeVisible();
  await page.getByRole('button', { name: /Evergreen/ }).click();
  await expect(other.locator('html')).toHaveAttribute('data-custom-palette', 'true');
  await expect
    .poll(() =>
      other.locator('html').evaluate((element) => element.style.getPropertyValue('--appearance-canvas')),
    )
    .toBe(APPEARANCE_PRESETS[2].colors.canvas);

  await other.evaluate((key) => localStorage.setItem(key, '{ invalid'), APPEARANCE_STORAGE_KEY);
  await expect(
    page.getByText('Another tab supplied an invalid appearance. Your current appearance was kept.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /Evergreen/ })).toHaveAttribute('aria-pressed', 'true');
  await other.evaluate((key) => localStorage.removeItem(key), APPEARANCE_STORAGE_KEY);
  await expect(page.getByRole('button', { name: /Midnight Atlas/ })).toHaveAttribute('aria-pressed', 'true');
  expect(await archiveData(page)).toEqual(archive);
  await other.close();
});

test('rejects invalid stored data without replacing it and reports unavailable browser storage', async ({
  page,
}) => {
  await openSettings(page);
  const archive = await archiveData(page);
  await page.evaluate((key) => localStorage.setItem(key, '{ broken'), APPEARANCE_STORAGE_KEY);
  await page.reload();
  await expect(page.getByText(/Saved appearance could not be read/)).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), APPEARANCE_STORAGE_KEY)).toBe('{ broken');
  await expect(page.getByRole('button', { name: /Midnight Atlas/ })).toHaveAttribute('aria-pressed', 'true');

  await page.evaluate((key) => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new Error('Storage unavailable');
      return original.call(this, name, value);
    };
  }, APPEARANCE_STORAGE_KEY);
  await page.getByRole('button', { name: /Ember/ }).click();
  await expect(
    page.getByText(/Appearance changed for this tab, but browser storage is unavailable/),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /Ember/ })).toHaveAttribute('aria-pressed', 'true');
  expect(await archiveData(page)).toEqual(archive);
});

test('validates custom styles and appearance files, and can recover from styles that hide the interface', async ({
  page,
}) => {
  await openSettings(page);
  const archive = await archiveData(page);
  await page.getByText('Advanced styles & portability').click();
  const css = page.getByLabel('Custom CSS');
  await css.fill('.page-heading h1 { color: #7fbaff; }');
  await page.getByRole('button', { name: 'Apply custom CSS' }).click();
  await expect(page.getByText('Custom styles applied on this browser.')).toBeVisible();
  await expect(page.locator('.page-heading h1')).toHaveCSS('color', 'rgb(127, 186, 255)');

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export appearance' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('mythos-appearance.json');
  const exported = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(exported).toEqual({ ...DEFAULT_APPEARANCE, customCss: '.page-heading h1 { color: #7fbaff; }' });
  expect(exported).not.toHaveProperty('entries');

  for (const bad of [
    'body { background: url(https://example.invalid/x); }',
    'body { color: red !important; }',
    'body { color: red; & * { display: none; } }',
  ]) {
    await css.fill(bad);
    await page.getByRole('button', { name: 'Apply custom CSS' }).click();
    await expect(page.locator('.appearance-studio [role="alert"]')).toBeVisible();
    expect((await savedAppearance(page)).customCss).toBe(exported.customCss);
  }

  const file = page.getByLabel('Choose an appearance file');
  const upload = (content: unknown) => ({
    name: 'appearance.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(content)),
  });
  await file.setInputFiles(upload({ ...exported, version: 999 }));
  await expect(page.getByText(/not a valid MYTHOS appearance file/)).toBeVisible();
  await file.setInputFiles(
    upload({ ...exported, customCss: 'body { background: url(https://example.invalid/x); }' }),
  );
  await expect(page.getByText(/not a valid MYTHOS appearance file/)).toBeVisible();
  await file.setInputFiles({
    name: 'huge.json',
    mimeType: 'application/json',
    buffer: Buffer.alloc(32_769, 32),
  });
  await expect(page.getByText(/not a valid MYTHOS appearance file/)).toBeVisible();
  expect(await savedAppearance(page)).toEqual(exported);

  const imported = { ...exported, colors: APPEARANCE_PRESETS[4].colors, customCss: '' };
  page.once('dialog', (dialog) => dialog.dismiss());
  await file.setInputFiles(upload(imported));
  expect(await savedAppearance(page)).toEqual(exported);
  page.once('dialog', (dialog) => dialog.accept());
  await file.setInputFiles(upload(imported));
  await expect(page.getByText('Appearance imported on this browser.')).toBeVisible();
  expect(await savedAppearance(page)).toEqual(imported);

  await css.fill('body * { display: none; }');
  await page.getByRole('button', { name: 'Apply custom CSS' }).click();
  await expect(page.locator('.app-shell')).toBeHidden();
  await page.goto('/?safe-appearance=1#settings');
  await expect(page.getByText(/Safe appearance is active for this visit/)).toBeVisible();
  await page.getByText('Advanced styles & portability').click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Reset appearance' }).click();
  expect(await savedAppearance(page)).toEqual(DEFAULT_APPEARANCE);
  expect(await archiveData(page)).toEqual(archive);
  await page.goto('/#settings');
  await expect(page.getByRole('heading', { name: 'Archive settings' })).toBeVisible();
});

test('off and operating-system reduced motion suppress decorative movement while controls remain usable', async ({
  page,
}) => {
  await openSettings(page);
  await page.getByText('Fine-tune your space').click();
  await page.getByLabel('Motion style').selectOption('off');
  await expect(page.getByLabel('Animation speed')).toBeDisabled();
  await expect(page.locator('html')).toHaveCSS('scroll-behavior', 'auto');
  await page.setViewportSize({ width: 320, height: 720 });
  expect(
    await page
      .locator('#archive-navigation')
      .evaluate((element) => getComputedStyle(element).transitionDelay),
  ).toBe('0s');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  const card = page.locator('.entry-card').first();
  await card.hover();
  expect(await card.evaluate((element) => getComputedStyle(element).transform)).toBe('none');
  const tilt = await card.evaluate((element) => {
    element.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: 10 }),
    );
    element.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: 30 }),
    );
    return (element as HTMLElement).style.getPropertyValue('--velocity-tilt');
  });
  expect(tilt).toBe('');
  await page.getByRole('button', { name: 'List view' }).click();
  await expect(page.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByText('Fine-tune your space').click();
  await page.getByLabel('Motion style').selectOption('full');
  await page.getByLabel('Animation speed').selectOption('slow');
  expect(
    await page
      .locator('html')
      .evaluate((element) => getComputedStyle(element).getPropertyValue('--motion-slow').trim()),
  ).toBe('650ms');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('html')).toHaveCSS('scroll-behavior', 'auto');
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  await page.getByRole('button', { name: 'Grid view' }).click();
  const reducedCard = page.locator('.entry-card').first();
  await reducedCard.hover();
  expect(await reducedCard.evaluate((element) => getComputedStyle(element).transform)).toBe('none');
  expect(
    await reducedCard.evaluate((element) => parseFloat(getComputedStyle(element).transitionDuration)),
  ).toBeLessThan(0.001);
  await expect(page.locator('.entry-card-main').first()).toBeVisible();
});

test('built-in palettes remain accessible across core screens, welcome, shared reading, and mobile', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSettings(page);
  for (const preset of APPEARANCE_PRESETS) {
    await page.getByRole('button', { name: new RegExp(preset.name) }).click();
    await expectAccessible(page);
  }
  await page.getByText('Fine-tune your space').click();
  await page.getByText('Advanced styles & portability').click();
  await expectAccessible(page);
  for (const name of [
    'Overview',
    'All Entries',
    'Collections',
    'Timeline',
    'Relationship Web',
    'Assistant',
  ]) {
    await page
      .getByRole('button', { name, exact: name !== 'Timeline' })
      .first()
      .click();
    await expectAccessible(page);
  }
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  await expectAccessible(page);
  await page.getByRole('dialog').locator('summary').filter({ hasText: 'Structured details' }).click();
  await expectAccessible(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: /Search your archive/ }).click();
  await page.getByRole('dialog').getByLabel('Search archive').fill('Elowen');
  await expectAccessible(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'All Entries', exact: true }).click();
  await page.locator('.entry-card-main').first().click();
  await expectAccessible(page);
  await page
    .getByRole('dialog')
    .getByRole('tab', { name: /Revision history/ })
    .click();
  await expectAccessible(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await page.getByRole('button', { name: 'New collection' }).click();
  await expectAccessible(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByText('Fine-tune your space').click();
  await expectAccessible(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Open navigation' }).click();
  const navigation = page.locator('#archive-navigation');
  expect(await navigation.evaluate((element) => getComputedStyle(element).transitionDelay)).toBe('0s');
  await expect(navigation).toHaveClass(/mobile-open/);
  await expect(navigation.getByRole('button', { name: 'Close navigation' })).toBeFocused();
  await expect(navigation.getByRole('button', { name: 'Overview', exact: true })).toBeVisible();
  await expect(navigation.locator('.universe-switcher')).toHaveAccessibleName(/The Aetherian Chronicles/);
  await expectAccessible(page);

  const other = await context.newPage();
  await other.emulateMedia({ reducedMotion: 'reduce' });
  await other.goto('/');
  await expect(other.getByRole('button', { name: 'Continue with a local archive' })).toBeVisible();
  await expectAccessible(other);
  await other.setViewportSize({ width: 390, height: 844 });
  await expectAccessible(other);
  expect(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const sample = createSampleWorkspace().entries[0];
  await other.route('**/rest/v1/rpc/mythos_read_share', async (route) => {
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
      body: JSON.stringify({
        name: 'A shared world',
        entries: [{ ...snapshotEntry(sample), id: sample.id, image: '' }],
      }),
    });
  });
  await other.goto('/#share/11111111-1111-4111-8111-111111111111');
  await expect(other.getByRole('heading', { name: 'A shared world' })).toBeVisible();
  await expectAccessible(other);
  await other.close();
});
