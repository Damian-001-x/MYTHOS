import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { chromium, expect, request } from '@playwright/test';

// This is intentionally anonymous and read-only: it creates no account, sends
// no AI request, and keeps the sample archive inside an isolated browser.
const target = new URL(process.env.MYTHOS_SMOKE_ORIGIN || 'https://mythos-codex.vercel.app');
if (
  !['http:', 'https:'].includes(target.protocol) ||
  target.username ||
  target.password ||
  target.pathname !== '/' ||
  target.search ||
  target.hash
) {
  throw new Error(
    'MYTHOS_SMOKE_ORIGIN must be an HTTP(S) origin without credentials, a path, query, or fragment.',
  );
}
const origin = target.origin;
const verifyEdgeGuard = process.env.MYTHOS_SMOKE_EDGE === '1';
let edgeOrigin = '';
let publishableKey = '';
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
const browser = await chromium.launch(
  executablePath ? { executablePath, args: ['--no-sandbox'] } : undefined,
);
const context = await browser.newContext({
  viewport: { width: 320, height: 800 },
  reducedMotion: 'reduce',
});
const page = await context.newPage();
const pageErrors = [];
let assistantPosts = 0;
page.on('pageerror', (error) => pageErrors.push(error.message));
page.on('request', (request) => {
  if (new URL(request.url()).pathname === '/api/assistant' && request.method() === 'POST')
    assistantPosts += 1;
});

try {
  const response = await page.goto(`${origin}/#assistant`, {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Welcome, Archivist.' })).toBeVisible({ timeout: 15_000 });
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('DM Sans');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByLabel('Email address').fill('private-preview@example.invalid');
  await page.getByLabel('Password', { exact: true }).fill('private-preview-password');
  const welcomeLauncher = page
    .locator('.landing-nav')
    .getByRole('button', { name: 'Ask AI — open assistant' });
  await welcomeLauncher.click();
  let contextualAssistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await expect(contextualAssistant.getByLabel('Context text to be sent')).toHaveText(
    'MYTHOS area: Welcome\nNo archive excerpt selected.',
  );
  await expect(contextualAssistant).not.toContainText('private-preview');
  await expect(contextualAssistant.getByRole('checkbox', { name: /I agree to send/ })).toBeDisabled();
  await contextualAssistant.getByRole('button', { name: 'Close dialog' }).click();
  await expect(welcomeLauncher).toBeFocused();
  await expect(page.getByLabel('Email address')).toHaveValue('private-preview@example.invalid');
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('private-preview-password');
  await page.getByLabel('Email address').clear();
  await page.getByLabel('Password', { exact: true }).clear();
  expect(assistantPosts).toBe(0);

  if (verifyEdgeGuard) {
    // Intercept a synthetic sign-in before it leaves the browser. This obtains
    // only the intentionally public Supabase key already shipped by the app;
    // no account is created and no credentials are sent to the auth service.
    const authRoute = /\/auth\/v1\/token(?:\?.*)?$/;
    await page.route(authRoute, async (route) => {
      const url = new URL(route.request().url());
      const key = route.request().headers().apikey || '';
      if (
        url.protocol === 'https:' &&
        url.hostname.endsWith('.supabase.co') &&
        key.startsWith('sb_publishable_')
      ) {
        edgeOrigin = url.origin;
        publishableKey = key;
      }
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: '{"error":"synthetic sign-in stopped"}',
      });
    });
    await page.getByLabel('Email address').fill('smoke-test@example.invalid');
    await page.getByLabel('Password', { exact: true }).fill('synthetic-password-not-sent');
    await page.getByRole('button', { name: 'Enter the Codex' }).click();
    await expect.poll(() => Boolean(edgeOrigin && publishableKey)).toBe(true);
    await page.unroute(authRoute);
  }

  const image = await context.request.get(`${origin}/images/realm-hero.webp`);
  expect(image.status()).toBe(200);
  expect(image.headers()['content-type']).toContain('image/');

  await page.getByRole('button', { name: 'Continue with a local archive' }).click();
  await expect(page.getByRole('heading', { name: 'Archivist’s assistant' })).toBeVisible();
  const primary = page.getByRole('radio', { name: /Gemini Primary/i });
  await expect(primary).toBeChecked();
  await expect(primary).toBeDisabled();
  await expect(page.getByRole('radio', { name: /Gemini Alternate/i })).toBeVisible();
  await expect(page.getByRole('radio', { name: /OpenAI Alternative/i })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Claude Alternative/i })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask the assistant' })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const launcher = page.locator('.topbar').getByRole('button', { name: 'Ask AI — open assistant' });
  await launcher.click();
  contextualAssistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await expect(contextualAssistant.getByLabel('Context text to be sent')).toHaveText(
    'MYTHOS area: Assistant\nNo archive excerpt selected.',
  );
  await expect(contextualAssistant.getByRole('checkbox', { name: /I agree to send/ })).toBeDisabled();
  await contextualAssistant.getByRole('button', { name: 'Close dialog' }).click();
  await expect(launcher).toBeFocused();
  const studioLauncher = page.getByRole('button', { name: 'Create & complete entries' });
  await studioLauncher.click();
  const studio = page.getByRole('dialog', { name: 'Create & complete entries' });
  await expect(studio.getByRole('radio', { name: 'Create new entries' })).toBeChecked();
  await expect(studio.getByRole('radio', { name: /Review first/ })).toBeChecked();
  await studio.getByLabel('Creative brief').fill('A local preview that is never sent.');
  await studio.getByLabel('Number of entries').selectOption('5');
  await studio.getByRole('radio', { name: /Automatically save/ }).check();
  await expect(studio.getByRole('region', { name: 'Exact AI requests to be sent' })).toContainText(
    'A local preview that is never sent.',
  );
  await expect(studio.getByRole('checkbox', { name: /I agree to send/ })).toBeDisabled();
  await studio.getByRole('radio', { name: 'Complete saved entries' }).check();
  await studio.getByRole('checkbox', { name: /Elowen Veyr/ }).check();
  await expect(studio.getByRole('region', { name: 'Exact AI requests to be sent' })).toContainText(
    'Elowen Veyr',
  );
  expect(await studio.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
  await studio.getByLabel('Creative guidance').clear();
  await studio.getByRole('button', { name: 'Close dialog' }).click();
  await expect(studioLauncher).toBeFocused();
  expect(assistantPosts).toBe(0);

  await page.evaluate(() => {
    window.location.hash = 'all';
  });
  await expect(page.getByText('Advanced search tips')).toBeVisible();
  await page.getByLabel('Search All entries').fill('? type:Character tag:Starbound -status:Draft');
  await expect(page.locator('.entry-card-main')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Elowen Veyr' })).toBeVisible();
  await page.getByLabel('Search All entries').fill('? unknown:value');
  await expect(page.getByRole('status').filter({ hasText: 'Unknown search field' })).toBeVisible();
  await expect(page.locator('.entry-card-main')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.waitForFunction(() => localStorage.getItem('mythos-codex.workspace.v1') !== null);
  const archiveBefore = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('mythos-codex.workspace.v1') || 'null'),
  );
  const createdDay = archiveBefore.entries.find((entry) => entry.id === 'el-01').createdAt.slice(0, 10);
  await page.getByLabel('Search All entries').fill(`? title:Elowen created:${createdDay}`);
  await expect(page.locator('.entry-card-main')).toHaveCount(1);
  await page.getByLabel('Search All entries').fill('? created:2023-02-29');
  await expect(page.getByRole('status').filter({ hasText: 'valid UTC date' })).toBeVisible();
  await expect(page.locator('.entry-card-main')).toHaveCount(0);
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  await editor
    .getByLabel(/Story & notes/)
    .fill(
      'A **local preview**.\n\n| Role | Name |\n| --- | --- |\n| Keeper | Elowen |\n\n> [!NOTE]\n> A local callout.\n\n> [!SPOILER]\n> A local spoiler.',
    );
  const draftLauncher = editor.getByRole('button', { name: 'Ask AI about draft — current editor' });
  await draftLauncher.click();
  contextualAssistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await expect(contextualAssistant.getByLabel('Context text to be sent')).toContainText(
    'A **local preview**.',
  );
  await contextualAssistant.getByRole('button', { name: 'Close dialog' }).click();
  await expect(draftLauncher).toBeFocused();
  await expect(editor.getByLabel(/Story & notes/)).toHaveValue(/A \*\*local preview\*\*/);
  expect(assistantPosts).toBe(0);
  await editor.getByText('Preview notes', { exact: true }).click();
  await expect(editor.getByRole('region', { name: 'Notes preview' }).locator('strong')).toHaveText(
    'local preview',
  );
  await expect(
    editor.getByRole('region', { name: 'Notes preview' }).getByRole('cell', { name: 'Keeper' }),
  ).toBeVisible();
  const preview = editor.getByRole('region', { name: 'Notes preview' });
  await expect(preview.getByRole('note')).toContainText('A local callout.');
  const spoiler = preview.locator('details.markdown-spoiler');
  await expect(spoiler.getByText('A local spoiler.')).toBeHidden();
  await spoiler.locator('summary').click();
  await expect(spoiler.getByText('A local spoiler.')).toBeVisible();
  await editor.getByText('Structured details').click();
  const identity = editor.locator('.detail-template-group').filter({ hasText: 'Identity' });
  await identity.locator('summary').click();
  await identity.getByRole('button', { name: 'Add: Titles' }).click();
  await editor.getByLabel('Detail 1 value').fill('Temporary local smoke title');
  await identity.getByRole('button', { name: 'Add Identity details' }).click();
  await expect(editor.locator('.structured-field-row')).toHaveCount(10);
  await expect(editor.getByLabel('Detail 1 value')).toHaveValue('Temporary local smoke title');
  page.once('dialog', (dialog) => dialog.accept());
  await editor.getByRole('button', { name: 'Close dialog' }).click();
  await expect(editor).toHaveCount(0);

  await page.setViewportSize({ width: 1100, height: 800 });
  await page.getByRole('button', { name: 'Collapse navigation' }).click();
  await expect(page.locator('#archive-navigation')).toHaveCSS('width', '72px');
  await page.getByRole('button', { name: 'Expand navigation' }).click();
  await page.setViewportSize({ width: 320, height: 800 });
  await page.evaluate(() => {
    window.location.hash = 'overview';
  });
  await expect(page.getByRole('region', { name: 'Favorite entries' })).toContainText('Elowen Veyr');
  await expect(page.getByRole('region', { name: 'Draft entries' })).toContainText('Kael Ashborne');
  await expect(page.getByRole('region', { name: 'Recently created' })).toBeVisible();
  const lorePortal = page
    .getByRole('navigation', { name: 'Browse the codex by category' })
    .getByRole('button', { name: /^Browse Lore & history/ });
  await expect(lorePortal).toContainText('1 entry');
  await lorePortal.click();
  await expect(page.getByRole('button', { name: 'Reading view' })).toHaveAttribute('aria-pressed', 'true');
  const loreReader = page.getByRole('region', { name: 'Lore reading room' });
  await expect(loreReader.getByRole('heading', { name: 'The Weave Between Worlds' })).toBeVisible();
  await expect(loreReader.locator('.reading-page-body')).toContainText('The Weave is not a source of power');
  const openLore = loreReader.getByRole('button', { name: 'Open full entry' });
  await openLore.click();
  const loreDetail = page.getByRole('dialog', { name: 'The Weave Between Worlds' });
  await expect(loreDetail.getByRole('tab', { name: 'Overview' })).toBeVisible();
  await loreDetail.getByRole('button', { name: 'Close dialog' }).click();
  await expect(openLore).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.evaluate(() => {
    window.location.hash = 'overview';
  });
  await expect(page.getByRole('region', { name: 'Favorite entries' })).toBeVisible();
  await page.getByRole('button', { name: 'Search archive', exact: true }).click();
  let searchDialog = page.getByRole('dialog', { name: 'Search your archive' });
  await searchDialog.getByRole('textbox', { name: 'Search archive' }).fill('local smoke search');
  await searchDialog.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Search archive', exact: true }).click();
  searchDialog = page.getByRole('dialog', { name: 'Search your archive' });
  await expect(searchDialog.getByRole('region', { name: 'Recent searches' })).toContainText(
    'local smoke search',
  );
  await searchDialog.getByRole('button', { name: 'Clear recent searches' }).click();
  await searchDialog.getByRole('button', { name: 'Close dialog' }).click();
  await page.evaluate(() => {
    window.location.hash = 'characters';
  });
  await page.locator('.entry-card-main').filter({ hasText: 'Elowen Veyr' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Edit outgoing guardian of connection with The Astral Compass' })
    .click();
  const connectionEditor = page.getByRole('dialog', { name: 'Edit connection' });
  await connectionEditor.getByLabel('Relationship').fill(' MEMBER OF ');
  await connectionEditor
    .getByRole('combobox', { name: 'Connected entry', exact: true })
    .selectOption('fac-01');
  await connectionEditor.getByRole('button', { name: 'Save connection' }).click();
  await expect(connectionEditor.getByRole('alert')).toContainText('already have this directional connection');
  page.once('dialog', (dialog) => dialog.accept());
  await connectionEditor.getByRole('button', { name: 'Cancel' }).click();
  await page
    .getByRole('dialog', { name: 'Elowen Veyr' })
    .getByRole('button', { name: 'Close dialog' })
    .click();
  await page.evaluate(() => {
    window.location.hash = 'relationships';
  });
  const graphControls = page.getByRole('group', { name: 'Diagram node controls' });
  await graphControls.getByRole('button', { name: 'Expand connected entries' }).click();
  await expect(graphControls).toContainText('3 expanded');
  await graphControls.getByRole('button', { name: 'Pin selected entry' }).click();
  await expect(graphControls).toContainText('1 of 11 pinned');
  await graphControls.getByRole('button', { name: 'Hide selected entry' }).click();
  await expect(graphControls).toContainText('1 hidden');
  const svgDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export diagram SVG' }).click();
  const svgFile = await svgDownload;
  expect(svgFile.suggestedFilename()).toBe('mythos-relationship-web.svg');
  const svg = await readFile(await svgFile.path(), 'utf8');
  expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
  expect(svg).not.toContain('<title>Elowen Veyr</title>');
  await graphControls.getByRole('button', { name: 'Show hidden entries' }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.evaluate(() => {
    window.location.hash = 'collections';
  });
  await page.getByRole('button', { name: 'Edit The Founding Legends' }).click();
  const collectionEditor = page.getByRole('dialog', { name: 'Edit collection' });
  const order = collectionEditor.getByLabel('Collection entry order');
  await order.selectOption('event-01');
  await collectionEditor.getByRole('button', { name: 'Move earlier' }).click();
  await expect(collectionEditor.getByRole('status')).toContainText('position 2 of 3');
  expect(
    await order.locator('option').evaluateAll((options) => options.map((option) => option.value)),
  ).toEqual(['el-01', 'event-01', 'art-01']);
  page.once('dialog', (dialog) => dialog.accept());
  await collectionEditor.getByRole('button', { name: 'Cancel' }).click();
  await expect(collectionEditor).toHaveCount(0);
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('mythos-codex.workspace.v1') || 'null')),
  ).toEqual(archiveBefore);
  await page.evaluate(() => {
    window.location.hash = 'settings';
  });
  await expect(page.getByRole('heading', { name: 'Archive settings' })).toBeVisible();
  await page.getByLabel('Choose multiple Markdown files').setInputFiles([
    { name: 'smoke.md', mimeType: 'text/markdown', buffer: Buffer.from('# Smoke preview\nLocal notes') },
    { name: 'duplicate.md', mimeType: 'text/markdown', buffer: Buffer.from('# Elowen Veyr\nDuplicate') },
  ]);
  const importPreview = page.getByRole('dialog', { name: 'Preview Markdown import' });
  await expect(importPreview).toContainText('1 ready · 1 duplicate skipped');
  await expect(importPreview.getByLabel('Entry name for file 1')).toHaveValue('Smoke preview');
  expect(await importPreview.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
  await importPreview.getByRole('button', { name: 'Cancel' }).click();
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('mythos-codex.workspace.v1') || 'null')),
  ).toEqual(archiveBefore);
  await page.getByRole('button', { name: /Parchment/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-appearance-scheme', 'light');
  await page.reload();
  await expect(page.getByRole('button', { name: /Parchment/ })).toHaveAttribute('aria-pressed', 'true', {
    timeout: 15_000,
  });
  await page.getByText('Fine-tune your space').click();
  await page.getByLabel('Motion style').selectOption('off');
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('mythos-codex.workspace.v1') || 'null')),
  ).toEqual(archiveBefore);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.evaluate(() => {
    window.location.hash = 'admin';
  });
  await expect(page.getByText('A verified administrator account is required.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Admin console' })).toHaveCount(0);
  expect(pageErrors).toEqual([]);
  expect(assistantPosts).toBe(0);

  const api = await request.newContext();
  try {
    for (const response of [
      await api.get(`${origin}/api/assistant`),
      await api.post(`${origin}/api/assistant`, { data: {} }),
    ]) {
      expect(response.status()).toBe(401);
      expect(await response.json()).toEqual({ error: 'Sign in to use the assistant.' });
    }
    const unsupported = await api.delete(`${origin}/api/assistant`);
    expect(unsupported.status()).toBe(405);
    expect(unsupported.headers().allow).toBe('GET, POST');
    if (verifyEdgeGuard) {
      // A publishable key alone is not a user session. The function must reach
      // its own guard and reject the anonymous caller before any quota or AI use.
      const edge = await api.post(`${edgeOrigin}/functions/v1/mythos-ai`, {
        headers: { apikey: publishableKey },
        data: {},
      });
      expect(edge.status()).toBe(401);
      expect(await edge.json()).toEqual({ error: 'Sign in to use the assistant.' });
      const wrongMethod = await api.get(`${edgeOrigin}/functions/v1/mythos-ai`, {
        headers: { apikey: publishableKey },
      });
      expect(wrongMethod.status()).toBe(405);
    }
  } finally {
    await api.dispose();
  }
  console.log(
    'Anonymous deployment smoke passed: welcome, AI entry studio, contextual assistant and draft preview, navigation, category portals and lore reader, search, Markdown blocks and import preview, detail prompts, connection editing, collection ordering, graph controls and SVG, appearance, models, admin denial, and API guards.',
  );
} finally {
  await browser.close();
}
