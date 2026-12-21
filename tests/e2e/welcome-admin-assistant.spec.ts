import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createSampleWorkspace, snapshotEntry } from '../../src/lib/archive';
import { APPEARANCE_PRESETS, APPEARANCE_STORAGE_KEY, DEFAULT_APPEARANCE } from '../../src/lib/appearance';

const endpoint = 'https://cloud-test.example.invalid';
const account = {
  id: '33333333-3333-4333-8333-333333333333',
  email: 'omnigodxgamez@gmail.com',
  email_confirmed_at: '2026-01-01T00:00:00Z',
  aud: 'authenticated',
  role: 'authenticated',
  app_metadata: {},
  user_metadata: {},
  created_at: '2026-01-01T00:00:00Z',
};

async function mockService(
  page: Page,
  isAdmin = false,
  options: { adminDelayMs?: number; assistantDelayMs?: number; geminiConfigured?: boolean } = {},
) {
  const requests: Array<{ path: string; body: unknown }> = [];
  let expired = 2;
  let aiEnabled = true;
  let accountLimit = 10;
  let globalLimit = 100;
  const providers = { gemini: true, openai: true, anthropic: true };
  const slots: Record<
    'gemini' | 'openai' | 'anthropic',
    { has_key: boolean; model: string | null; alternate_model: string | null; updated_at: string | null }
  > = {
    gemini: { has_key: false, model: null, alternate_model: null, updated_at: null },
    openai: { has_key: false, model: null, alternate_model: null, updated_at: null },
    anthropic: { has_key: false, model: null, alternate_model: null, updated_at: null },
  };
  const now = '2026-12-21T12:00:00.000Z';
  const sample = createSampleWorkspace();
  await page.route(`${endpoint}/**`, async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (method === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': '*',
        },
      });
    let body: unknown = null;
    try {
      body = route.request().postDataJSON();
    } catch {
      /* A GET has no JSON body. */
    }
    requests.push({ path: url.pathname, body });
    const json = (data: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(data),
        headers: { 'access-control-allow-origin': '*' },
      });
    if (url.pathname === '/auth/v1/token')
      return json({
        access_token: 'mock.header.signature',
        refresh_token: 'mock-refresh',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: account,
      });
    if (url.pathname === '/auth/v1/user') return json(account);
    if (url.pathname === '/auth/v1/signup') return json({ ...account, email_confirmed_at: null });
    if (url.pathname === '/auth/v1/recover') return json({});
    if (url.pathname === '/rest/v1/mythos_universes') return json([]);
    if (url.pathname === '/rest/v1/rpc/mythos_is_super_admin') return json(isAdmin);
    if (url.pathname === '/rest/v1/rpc/mythos_ai_slot_status') return json(slots);
    if (url.pathname === '/rest/v1/rpc/mythos_admin_save_ai_slot') {
      if (!isAdmin) return json({ code: '42501', message: 'Administrator access denied' }, 403);
      const change = body as {
        p_provider: keyof typeof slots;
        p_api_key: string | null;
        p_model: string;
        p_alternate_model: string | null;
      };
      slots[change.p_provider] = {
        has_key: true,
        model: change.p_model,
        alternate_model: change.p_alternate_model,
        updated_at: now,
      };
      return json({ provider: change.p_provider, has_key: true });
    }
    if (url.pathname === '/rest/v1/rpc/mythos_admin_remove_ai_slot') {
      if (!isAdmin) return json({ code: '42501', message: 'Administrator access denied' }, 403);
      const change = body as { p_provider: keyof typeof slots };
      slots[change.p_provider] = { has_key: false, model: null, alternate_model: null, updated_at: now };
      return json(true);
    }
    if (url.pathname === '/rest/v1/rpc/mythos_admin_overview') {
      if (!isAdmin) return json({ code: '42501', message: 'Administrator access denied' }, 403);
      if (options.adminDelayMs) await new Promise((resolve) => setTimeout(resolve, options.adminDelayMs));
      return json({
        generated_at: now,
        accounts: 7,
        confirmed_accounts: 5,
        universes: 4,
        entries: 32,
        updates_24h: 2,
        active_shares: 3,
        expired_shares: expired,
        ai_enabled: aiEnabled,
        ai_requests_today: 1,
        ai_account_limit: accountLimit,
        ai_global_limit: globalLimit,
        ai_providers: providers,
        ai_usage_history: Array.from({ length: 7 }, (_, i) => ({
          day: `2026-12-${String(15 + i).padStart(2, '0')}`,
          requests: i === 6 ? 1 : 0,
        })),
        recent_accounts: [
          {
            email: 'private-account@example.invalid',
            created_at: now,
            confirmed: true,
            last_sign_in_at: null,
          },
        ],
        recent_actions: expired ? [] : [{ action: 'cleanup_expired_shares', affected: 2, created_at: now }],
      });
    }
    if (url.pathname === '/rest/v1/rpc/mythos_admin_cleanup_expired_shares') {
      if (!isAdmin) return json({ code: '42501', message: 'Administrator access denied' }, 403);
      const removed = expired;
      expired = 0;
      return json(removed);
    }
    if (url.pathname === '/rest/v1/rpc/mythos_admin_set_ai_enabled') {
      if (!isAdmin) return json({ code: '42501', message: 'Administrator access denied' }, 403);
      aiEnabled = (body as { p_enabled: boolean }).p_enabled;
      return json(aiEnabled);
    }
    if (url.pathname === '/rest/v1/rpc/mythos_admin_set_ai_limits') {
      if (!isAdmin) return json({ code: '42501', message: 'Administrator access denied' }, 403);
      accountLimit = (body as { p_account_limit: number }).p_account_limit;
      globalLimit = (body as { p_global_limit: number }).p_global_limit;
      return json({ account_limit: accountLimit, global_limit: globalLimit });
    }
    if (url.pathname === '/rest/v1/rpc/mythos_admin_set_ai_provider') {
      if (!isAdmin) return json({ code: '42501', message: 'Administrator access denied' }, 403);
      const change = body as { p_provider: keyof typeof providers; p_enabled: boolean };
      providers[change.p_provider] = change.p_enabled;
      return json(change.p_enabled);
    }
    if (url.pathname === '/rest/v1/rpc/mythos_read_share')
      return json({
        name: 'A shared world',
        entries: [{ ...snapshotEntry(sample.entries[0]), id: sample.entries[0].id, image: '' }],
      });
    return json({ message: `Unexpected mock request: ${method} ${url.pathname}` }, 404);
  });
  await page.route('**/api/assistant', async (route) => {
    if (route.request().method() === 'GET') {
      requests.push({ path: '/api/assistant/models', body: null });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ai_enabled: aiEnabled,
          account_limit: accountLimit,
          global_limit: globalLimit,
          profiles: [
            {
              id: 'gemini-primary',
              provider: 'gemini',
              configured: options.geminiConfigured !== false,
              enabled: providers.gemini,
              model: options.geminiConfigured === false ? null : 'gemini-test-primary',
            },
            {
              id: 'gemini-alternate',
              provider: 'gemini',
              configured: true,
              enabled: providers.gemini,
              model: 'gemini-test-alternate',
            },
            {
              id: 'openai',
              provider: 'openai',
              configured: true,
              enabled: providers.openai,
              model: 'openai-test-model',
            },
            {
              id: 'anthropic',
              provider: 'anthropic',
              configured: true,
              enabled: providers.anthropic,
              model: 'claude-test-model',
            },
          ],
        }),
      });
    }
    const body = route.request().postDataJSON() as { profile: string };
    requests.push({ path: '/api/assistant', body });
    if (options.assistantDelayMs)
      await new Promise((resolve) => setTimeout(resolve, options.assistantDelayMs));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        answer: 'A reviewable suggestion, not a canon edit.',
        remaining: 9,
        profile: body.profile,
        model: 'test-model',
      }),
    });
  });
  return requests;
}

async function signInFromLanding(page: Page) {
  await page.getByLabel('Email address').fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Enter the Codex' }).click();
}

async function wcag(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
}

test('welcomes users first, supports registration and password reset, and does not create an archive until entered', async ({
  page,
}) => {
  const requests = await mockService(page);
  await page.goto('/#characters');
  await expect(page.getByRole('heading', { name: 'Welcome, Archivist.' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'))).toBeNull();
  await wcag(page);
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByLabel('Email address').fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill('my private password');
  await page.getByRole('button', { name: 'Create my account' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'confirm your email' })).toBeVisible();
  expect(requests.find((item) => item.path === '/auth/v1/signup')?.body).toMatchObject({
    email: account.email,
    password: 'my private password',
  });
  await page.getByRole('button', { name: 'Sign in', exact: true }).last().click();
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'check your inbox' })).toBeVisible();
  expect(requests.some((item) => item.path === '/auth/v1/recover')).toBe(true);
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await signInFromLanding(page);
  await expect(page.getByRole('heading', { name: /Characters/ }).first()).toBeVisible();
  expect(requests.some((item) => item.path === '/rest/v1/rpc/mythos_save_universe')).toBe(false);
});

test('preserves password-recovery links and anonymous share links', async ({ page, context }) => {
  const requests = await mockService(page);
  await page.goto(
    '/#access_token=mock.header.signature&refresh_token=mock-refresh&expires_in=3600&token_type=bearer&type=recovery',
  );
  await expect(page.getByRole('heading', { name: 'Choose a new password.' })).toBeVisible();
  await page.getByLabel('New password').fill('another private password');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back, Archivist.' })).toBeVisible();
  expect(
    requests.some(
      (item) =>
        item.path === '/auth/v1/user' &&
        (item.body as { password?: string } | null)?.password === 'another private password',
    ),
  ).toBe(true);

  const anonymousContext = await context.browser()!.newContext();
  const anonymous = await anonymousContext.newPage();
  await mockService(anonymous);
  await anonymous.goto('/#share/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  await expect(anonymous.getByRole('heading', { name: 'A shared world' })).toBeVisible();
  await expect(anonymous.getByRole('heading', { name: 'Elowen Veyr' })).toBeVisible();
  expect(await anonymous.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'))).toBeNull();
  await anonymousContext.close();
});

test('does not unmount an open editor if a recovery event arrives from another tab', async ({ page }) => {
  await mockService(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Continue with a local archive' }).click();
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('An unsaved story');
  await page.evaluate((user) => {
    const channel = new BroadcastChannel('sb-cloud-test-auth-token');
    channel.postMessage({
      event: 'PASSWORD_RECOVERY',
      session: {
        access_token: 'mock.header.signature',
        refresh_token: 'mock-refresh',
        expires_in: 3600,
        token_type: 'bearer',
        user,
      },
    });
    setTimeout(() => channel.close(), 100);
  }, account);
  await expect(page).toHaveTitle('Settings · Mythos Codex');
  await expect(editor.getByLabel(/Entry name/)).toHaveValue('An unsaved story');
  await expect(page.getByRole('heading', { name: 'Choose a new password.' })).toHaveCount(0);
});

test('keeps a local-only path, responsive welcome layout, and reduced motion', async ({ page }) => {
  await mockService(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome, Archivist.' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Continue with a local archive' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back, Archivist.' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Welcome back, Archivist.' })).toBeVisible();
});

test('does not grant admin access from the email displayed in the browser', async ({ page }) => {
  await mockService(page, false);
  await page.goto('/#admin');
  await signInFromLanding(page);
  await expect(page.getByText('A verified administrator account is required.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Admin console' })).toHaveCount(0);
});

test('shows server-authorized admin signals, confirms cleanup, and sends only aggregate metrics for AI review', async ({
  page,
}) => {
  const requests = await mockService(page, true);
  await page.goto('/#admin');
  await signInFromLanding(page);
  await expect(page.getByRole('heading', { name: /Admin console/ })).toBeVisible();
  await expect(page.getByText('private-account@example.invalid')).toBeVisible();
  await wcag(page);
  await page.getByRole('button', { name: 'Prepare this snapshot for review' }).click();
  await expect(page.getByLabel('Information to be sent')).toContainText('"accounts": 7');
  await expect(page.getByLabel('Information to be sent')).not.toContainText(
    'private-account@example.invalid',
  );
  await page.getByRole('checkbox', { name: /I agree to send/ }).check();
  await page.getByRole('button', { name: 'Ask the assistant' }).click();
  await expect(page.getByLabel('Assistant suggestion')).toContainText('reviewable suggestion');
  const sent = requests.find((item) => item.path === '/api/assistant')?.body as {
    context: string;
    consent: boolean;
  };
  expect(sent.consent).toBe(true);
  expect(sent.context).not.toContain('private-account@example.invalid');
  expect(sent.context).not.toContain('Elowen');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Remove expired links' }).click();
  await expect(page.getByText('Removed 2 expired links.')).toBeVisible();
  await expect(page.getByText('No expired links to clean up.')).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Pause new AI requests' }).click();
  await expect(page.getByText('New AI requests are paused.', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Resume AI requests' })).toBeVisible();
});

test('lets the administrator safely add, update and remove write-only AI slots', async ({ page }) => {
  const requests = await mockService(page, true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#admin');
  await signInFromLanding(page);
  await expect(page.getByRole('heading', { name: 'AI provider keys' })).toBeVisible();
  const section = page.getByRole('region', { name: 'AI provider keys' });
  const gemini = section.locator('details').filter({ hasText: 'Google · primary' });
  await expect(gemini).toContainText('No in-app key');
  await gemini.locator('summary').click();
  await gemini.getByLabel('Gemini API key').fill('test-key-for-browser-only');
  await gemini.getByLabel('Gemini primary model ID').fill('gemini-example');
  await gemini.getByLabel('Gemini alternate model ID (optional)').fill('gemini-other');
  await wcag(page);
  page.once('dialog', (dialog) => dialog.dismiss());
  await gemini.getByRole('button', { name: 'Save Gemini slot' }).click();
  expect(requests.filter((item) => item.path.endsWith('mythos_admin_save_ai_slot'))).toHaveLength(0);
  page.once('dialog', (dialog) => dialog.accept());
  await gemini.getByRole('button', { name: 'Save Gemini slot' }).click();
  await expect(gemini.getByText(/Gemini slot saved/)).toBeVisible();
  await expect(gemini).toContainText('Key saved');
  await expect(gemini.getByLabel('Gemini API key (optional replacement)')).toHaveValue('');
  expect(requests.find((item) => item.path.endsWith('mythos_admin_save_ai_slot'))?.body).toEqual({
    p_provider: 'gemini',
    p_api_key: 'test-key-for-browser-only',
    p_model: 'gemini-example',
    p_alternate_model: 'gemini-other',
  });
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('test-key-for-browser-only');
  expect(await page.locator('body').innerText()).not.toContain('test-key-for-browser-only');
  await gemini.getByLabel('Gemini primary model ID').fill('gemini-updated');
  page.once('dialog', (dialog) => dialog.accept());
  await gemini.getByRole('button', { name: 'Save Gemini slot' }).click();
  await expect
    .poll(() => requests.filter((item) => item.path.endsWith('mythos_admin_save_ai_slot')).length)
    .toBe(2);
  expect(requests.filter((item) => item.path.endsWith('mythos_admin_save_ai_slot'))[1].body).toMatchObject({
    p_provider: 'gemini',
    p_api_key: null,
    p_model: 'gemini-updated',
  });
  await expect(gemini.getByRole('button', { name: 'Remove Gemini slot' })).toBeEnabled();
  page.once('dialog', (dialog) => dialog.accept());
  await gemini.getByRole('button', { name: 'Remove Gemini slot' }).click();
  await expect(gemini).toContainText('No in-app key');
  await expect(gemini.getByLabel('Gemini API key')).toHaveValue('');
  await page.setViewportSize({ width: 320, height: 800 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  await wcag(page);
});

test('the light palette remains readable in the authorized admin console and configured assistant', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await mockService(page, true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(({ key, appearance }) => localStorage.setItem(key, JSON.stringify(appearance)), {
    key: APPEARANCE_STORAGE_KEY,
    appearance: { ...DEFAULT_APPEARANCE, colors: APPEARANCE_PRESETS[4].colors },
  });
  await page.goto('/#admin');
  await signInFromLanding(page);
  await expect(page.getByRole('heading', { name: /Admin console/ })).toBeVisible();
  await expect(page.getByText('private-account@example.invalid')).toBeVisible();
  await wcag(page);
  const geminiSlot = page
    .getByRole('region', { name: 'AI provider keys' })
    .locator('details')
    .filter({ hasText: 'Google · primary' });
  await geminiSlot.locator('summary').click();
  await wcag(page);
  await geminiSlot.locator('summary').click();
  await page.getByRole('button', { name: 'Prepare this snapshot for review' }).click();
  await wcag(page);
  await page.getByRole('button', { name: 'Assistant', exact: true }).click();
  await expect(page.getByRole('radio', { name: /Gemini Primary/ })).toBeEnabled();
  await wcag(page);
  await page.setViewportSize({ width: 320, height: 800 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  await wcag(page);
});

test('sends only an explicitly selected excerpt with per-request consent, without changing canon', async ({
  page,
}) => {
  const requests = await mockService(page);
  await page.goto('/#assistant');
  await signInFromLanding(page);
  await expect(page.getByRole('heading', { name: 'Archivist’s assistant' })).toBeVisible();
  await wcag(page);
  expect(requests.filter((item) => item.path === '/api/assistant')).toHaveLength(0);
  const before = await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'));
  await page.getByLabel('Optional entry excerpt').selectOption({ label: 'Elowen Veyr · Character' });
  await expect(page.getByLabel('Information to be sent')).toContainText('Title: Elowen Veyr');
  await page.getByRole('checkbox', { name: /I agree to send/ }).check();
  await page.getByLabel('Your request').fill('Suggest a possible secret.');
  await expect(page.getByRole('button', { name: 'Ask the assistant' })).toBeDisabled();
  await page.getByRole('checkbox', { name: /I agree to send/ }).check();
  await page.getByRole('button', { name: 'Ask the assistant' }).click();
  await expect(page.getByLabel('Assistant suggestion')).toContainText('reviewable suggestion');
  const sent = requests.find((item) => item.path === '/api/assistant')?.body as {
    question: string;
    context: string;
    consent: boolean;
  };
  expect(sent.question).toBe('Suggest a possible secret.');
  expect(sent.context).toContain('Title: Elowen Veyr');
  expect(sent.context).not.toContain('Title: The Astral Compass');
  expect(sent.consent).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'))).toBe(before);
  await expect(page.getByRole('checkbox', { name: /I agree to send/ })).not.toBeChecked();
});

test('defaults to Gemini and requires fresh consent when a different provider is chosen', async ({
  page,
}) => {
  const requests = await mockService(page);
  await page.goto('/#assistant');
  await signInFromLanding(page);
  const gemini = page.getByRole('radio', { name: /Gemini Primary/ });
  await expect(gemini).toBeChecked();
  await expect(gemini).toBeEnabled();
  const consent = page.getByRole('checkbox', { name: /I agree to send/ });
  await consent.check();
  const openai = page.getByRole('radio', { name: /OpenAI Alternative/ });
  await page.locator('label.model-choice').filter({ has: openai }).click();
  await expect(openai).toBeChecked();
  await expect(consent).not.toBeChecked();
  await expect(
    page.getByText('I agree to send this request and the displayed context to OpenAI.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask the assistant' })).toBeDisabled();
  await consent.check();
  await page.getByRole('button', { name: 'Ask the assistant' }).click();
  await expect(page.getByLabel('Assistant suggestion')).toContainText('Model: test-model');
  expect(requests.find((item) => item.path === '/api/assistant')?.body).toMatchObject({
    profile: 'openai',
    consent: true,
  });
  expect(requests.filter((item) => item.path === '/api/assistant')).toHaveLength(1);
});

test('does not silently select another model when Gemini is not configured', async ({ page }) => {
  const requests = await mockService(page, false, { geminiConfigured: false });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  const gemini = page.getByRole('radio', { name: /Gemini Primary/ });
  await expect(gemini).toBeChecked();
  await expect(gemini).toBeDisabled();
  await expect(page.getByText('Choose a configured, enabled model to continue.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask the assistant' })).toBeDisabled();
  expect(requests.filter((item) => item.path === '/api/assistant')).toHaveLength(0);
  const claude = page.getByRole('radio', { name: /Claude Alternative/ });
  await page.locator('label.model-choice').filter({ has: claude }).click();
  await expect(
    page.getByText('I agree to send this request and the displayed context to Anthropic.'),
  ).toBeVisible();
  await page.getByRole('checkbox', { name: /I agree to send/ }).check();
  await page.getByRole('button', { name: 'Ask the assistant' }).click();
  await expect(page.getByLabel('Assistant suggestion')).toBeVisible();
  expect(requests.find((item) => item.path === '/api/assistant')?.body).toMatchObject({
    profile: 'anthropic',
  });
});

test('lets an administrator search recent accounts and review policy changes before applying them', async ({
  page,
}) => {
  const requests = await mockService(page, true);
  await page.goto('/#admin');
  await signInFromLanding(page);
  await expect(page.getByRole('heading', { name: 'Model control' })).toBeVisible();
  await expect(page.getByLabel('AI request claims by day').locator('li')).toHaveCount(7);
  await page.getByLabel('Search recent accounts').fill('no-such-account');
  await expect(page.getByText('No recent accounts match these filters.')).toBeVisible();
  await page.getByLabel('Search recent accounts').clear();
  await expect(page.getByText('private-account@example.invalid')).toBeVisible();
  await page.getByLabel('Per account (1–10)').fill('4');
  await page.getByLabel('Global (1–100)').fill('30');
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: 'Save limits' }).click();
  expect(requests.filter((item) => item.path.endsWith('mythos_admin_set_ai_limits'))).toHaveLength(0);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Save limits' }).click();
  await expect(page.getByText('Daily AI limits updated.')).toBeVisible();
  expect(requests.find((item) => item.path.endsWith('mythos_admin_set_ai_limits'))?.body).toEqual({
    p_account_limit: 4,
    p_global_limit: 30,
  });
  await expect(page.getByText('1/30 AI request claims today (UTC).')).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Pause Gemini' }).click();
  await expect(page.getByRole('button', { name: 'Enable Gemini' })).toBeVisible();
  expect(requests.find((item) => item.path.endsWith('mythos_admin_set_ai_provider'))?.body).toEqual({
    p_provider: 'gemini',
    p_enabled: false,
  });
});

test('keeps the model selector usable without horizontal overflow on a narrow screen', async ({ page }) => {
  await mockService(page);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  await expect(page.getByRole('radio', { name: /Gemini Primary/ })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await wcag(page);
});

test('offers a safe hold shortcut, cancels a drag, and retains a keyboard confirmation path', async ({
  page,
}) => {
  const requests = await mockService(page, true, { adminDelayMs: 1000 });
  let confirmations = 0;
  page.on('dialog', (dialog) => {
    confirmations++;
    void dialog.dismiss();
  });
  await page.goto('/#admin');
  await signInFromLanding(page);
  await expect(page.locator('.admin-skeleton')).toBeVisible();
  await expect(page.getByText('private-account@example.invalid')).toBeVisible();
  await expect(page.locator('.admin-skeleton')).toHaveCount(0);
  const button = page.getByRole('button', { name: 'Remove expired links' });
  await expect(button).toHaveAccessibleDescription(/Hold for one second/);
  await button.scrollIntoViewIfNeeded();
  const rect = (await button.boundingBox())!;
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await expect(button).toHaveClass(/is-holding/);
  await expect(button).toHaveClass(/is-armed/, { timeout: 3000 });
  expect(
    requests.filter((request) => request.path.endsWith('mythos_admin_cleanup_expired_shares')),
  ).toHaveLength(0);
  await page.mouse.move(rect.x - 20, rect.y - 20);
  await expect(button).not.toHaveClass(/is-holding/);
  await page.mouse.up();
  expect(
    requests.filter((request) => request.path.endsWith('mythos_admin_cleanup_expired_shares')),
  ).toHaveLength(0);
  expect(confirmations).toBe(0);

  await button.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => confirmations).toBe(1);
  expect(
    requests.filter((request) => request.path.endsWith('mythos_admin_cleanup_expired_shares')),
  ).toHaveLength(0);

  const holdRect = (await button.boundingBox())!;
  await page.mouse.move(holdRect.x + holdRect.width / 2, holdRect.y + holdRect.height / 2);
  await page.mouse.down();
  await expect(button).toHaveClass(/is-holding/);
  await expect(button).toHaveClass(/is-armed/, { timeout: 3000 });
  expect(
    requests.filter((request) => request.path.endsWith('mythos_admin_cleanup_expired_shares')),
  ).toHaveLength(0);
  await page.mouse.up();
  await expect(page.getByText('Removed 2 expired links.')).toBeVisible({ timeout: 4000 });
  expect(
    requests.filter((request) => request.path.endsWith('mythos_admin_cleanup_expired_shares')),
  ).toHaveLength(1);
  expect(confirmations).toBe(1);
});

test('shows indeterminate request progress and does not require decorative motion', async ({ page }) => {
  await mockService(page, false, { assistantDelayMs: 1200 });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  await expect(page.getByRole('heading', { name: 'Archivist’s assistant' })).toBeVisible();
  await page.getByLabel('Your request').fill('What is a possible title?');
  await page.getByRole('checkbox', { name: /I agree to send/ }).check();
  const submit = page.getByRole('button', { name: 'Ask the assistant' });
  await submit.click();
  const busy = page.getByRole('button', { name: 'Thinking…' });
  await expect(busy).toHaveAttribute('aria-busy', 'true');
  await expect(busy).toBeDisabled();
  await expect(page.getByLabel('Assistant suggestion')).toBeVisible();
  await expect(submit).toHaveAttribute('aria-busy', 'false');
});

test('keeps magnetic and gliding welcome controls usable with a keyboard and reduced motion', async ({
  page,
}) => {
  await mockService(page);
  await page.goto('/');
  const cta = page.getByRole('button', { name: 'Begin your archive' });
  await expect(cta).toBeVisible();
  const rect = (await cta.boundingBox())!;
  await page.mouse.move(rect.x + rect.width - 4, rect.y + rect.height / 2);
  await expect
    .poll(() => cta.evaluate((element) => element.style.getPropertyValue('--magnet-x')))
    .not.toBe('');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect
    .poll(() => cta.locator('.magnetic-content').evaluate((element) => getComputedStyle(element).transform))
    .toBe('none');
  await cta.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Create account', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('heading', { name: 'Begin your story.' })).toBeVisible();
});

test.describe('touch input', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('a short tap opens the standard cleanup confirmation instead of requiring a hold', async ({
    page,
  }) => {
    const requests = await mockService(page, true);
    let confirmation = '';
    page.on('dialog', (dialog) => {
      confirmation = dialog.message();
      void dialog.dismiss();
    });
    await page.goto('/#admin');
    await signInFromLanding(page);
    const button = page.getByRole('button', { name: 'Remove expired links' });
    await expect(button).toBeEnabled();
    await button.tap();
    await expect.poll(() => confirmation).toContain('Permanently remove ALL expired share links');
    expect(
      requests.filter((request) => request.path.endsWith('mythos_admin_cleanup_expired_shares')),
    ).toHaveLength(0);
  });
});
