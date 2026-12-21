import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createSampleWorkspace, snapshotEntry } from '../../src/lib/archive';
import { APPEARANCE_PRESETS, APPEARANCE_STORAGE_KEY, DEFAULT_APPEARANCE } from '../../src/lib/appearance';
import { assistantInstruction } from '../../src/lib/assistant-instruction';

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
  options: {
    adminDelayMs?: number;
    assistantDelayMs?: number;
    assistantFailures?: number;
    modelChangedOnce?: boolean;
    geminiConfigured?: boolean;
  } = {},
) {
  const requests: Array<{ path: string; body: unknown }> = [];
  let assistantFailures = options.assistantFailures ?? 0;
  let modelChangedOnce = options.modelChangedOnce ?? false;
  let primaryModel = 'gemini-test-primary';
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
              model: options.geminiConfigured === false ? null : primaryModel,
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
    const body = route.request().postDataJSON() as { profile: string; expectedModel: string };
    requests.push({ path: '/api/assistant', body });
    if (modelChangedOnce) {
      modelChangedOnce = false;
      primaryModel = 'gemini-test-primary-updated';
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'The selected AI model changed. Review its updated configuration and consent again.',
        }),
      });
    }
    if (options.assistantDelayMs)
      await new Promise((resolve) => setTimeout(resolve, options.assistantDelayMs));
    if (assistantFailures > 0) {
      assistantFailures -= 1;
      return route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({
          error:
            'The AI provider reached a rate or usage limit. Try later or ask an administrator to check provider quota and billing.',
        }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        answer: 'A reviewable suggestion, not a canon edit.',
        remaining: 9,
        profile: body.profile,
        model: body.expectedModel,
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
  await expect(page.getByLabel('Assistant suggestion')).toContainText('Model: openai-test-model');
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

test('offers a no-excerpt launcher on every archive page with locally chosen contextual starters', async ({
  page,
}) => {
  const requests = await mockService(page, true);
  await page.goto('/#overview');
  await signInFromLanding(page);
  const pages = [
    ['overview', 'Overview'],
    ['all', 'All Entries'],
    ['characters', 'Characters'],
    ['worlds', 'Worlds & Realms'],
    ['factions', 'Factions & Kingdoms'],
    ['abilities', 'Abilities & Powers'],
    ['artifacts', 'Artifacts'],
    ['lore', 'Lore & History'],
    ['species', 'Species & Creatures'],
    ['custom', 'Custom Entries'],
    ['timeline', 'Timeline'],
    ['relationships', 'Relationship Web'],
    ['collections', 'Collections'],
    ['assistant', 'Assistant'],
    ['admin', 'Admin console'],
    ['settings', 'Settings'],
  ] as const;
  for (const [hash, label] of pages) {
    await page.evaluate((value) => {
      window.location.hash = value;
    }, hash);
    await expect(page).toHaveTitle(`${label} · Mythos Codex`);
    const launcher = page.locator('.topbar').getByRole('button', { name: 'Ask AI — open assistant' });
    await expect(launcher).toBeVisible();
    await launcher.click();
    const dialog = page.getByRole('dialog', { name: 'Ask the assistant' });
    await expect(dialog.getByLabel('Context text to be sent')).toHaveText(
      `MYTHOS area: ${label}\nNo archive excerpt selected.`,
    );
    await expect(dialog.getByLabel('Your request')).toHaveValue('');
    if (hash === 'characters')
      await expect(dialog.getByRole('button', { name: 'Explore a character' })).toBeVisible();
    if (hash === 'timeline')
      await expect(dialog.getByRole('button', { name: 'Explore a timeline' })).toBeVisible();
    if (hash === 'overview') {
      await expect(dialog.getByRole('region', { name: 'Fixed instruction to be sent' })).toContainText(
        assistantInstruction,
      );
      await wcag(page);
    }
    await dialog.getByRole('button', { name: 'Close dialog' }).click();
    await expect(launcher).toBeFocused();
  }
  expect(requests.filter((item) => item.path === '/api/assistant')).toHaveLength(0);
});

test('reviews an explicitly requested unsaved draft without altering the editor or archive', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const requests = await mockService(page);
  await page.goto('/#all');
  await signInFromLanding(page);
  await page.waitForFunction(() => localStorage.getItem('mythos-codex.workspace.v1') !== null);
  const before = await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'));
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog', { name: 'Create an entry' });
  const notes = `${'N'.repeat(5000)}PRIVATE_TAIL_NOT_SHARED`;
  await editor.getByLabel(/Entry name/).fill('An unfinished private draft');
  await editor.getByLabel('Short description').fill('A private summary to review.');
  await editor.getByLabel(/Aliases/).fill('PRIVATE_ALIAS_NOT_SHARED');
  await editor.getByLabel(/Story & notes/).fill(notes);
  const launch = editor.getByRole('button', { name: 'Ask AI about draft — current editor' });
  await launch.click();
  const assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await expect(page.locator('dialog[open]')).toHaveCount(2);
  const labels = await page
    .locator('dialog[open]')
    .evaluateAll((dialogs) => dialogs.map((dialog) => dialog.getAttribute('aria-labelledby')));
  expect(labels[0]).toBeTruthy();
  expect(new Set(labels).size).toBe(2);
  expect(await assistant.locator('form').evaluate((form) => form.parentElement?.closest('form'))).toBeNull();
  const preview = assistant.getByLabel('Context text to be sent');
  await expect(preview).toContainText('Title: An unfinished private draft');
  await expect(preview).toContainText('Summary: A private summary to review.');
  await expect(preview).toContainText('Notes (first 5,000 characters):');
  await expect(preview).not.toContainText('PRIVATE_TAIL_NOT_SHARED');
  await expect(preview).not.toContainText('PRIVATE_ALIAS_NOT_SHARED');
  await expect(preview).not.toContainText('Elowen Veyr');
  await wcag(page);
  const include = assistant.getByRole('checkbox', { name: /Include the current editor excerpt/ });
  const consent = assistant.getByRole('checkbox', { name: /I agree to send/ });
  await assistant.getByRole('button', { name: 'Develop this draft' }).click();
  await consent.check();
  await include.uncheck();
  await expect(consent).not.toBeChecked();
  await expect(preview).toHaveText('MYTHOS area: All Entries\nNo archive excerpt selected.');
  await include.check();
  await consent.check();
  await assistant.getByLabel('Your request').fill('What questions should I ask about this draft?');
  await expect(consent).not.toBeChecked();
  await consent.check();
  await assistant.locator('label.model-choice').filter({ hasText: 'OpenAI' }).click();
  await expect(consent).not.toBeChecked();
  await consent.check();
  const exactPreview = await preview.textContent();
  await assistant.getByRole('button', { name: 'Ask the assistant' }).click();
  await expect(assistant.getByLabel('Assistant suggestion')).toContainText('reviewable suggestion');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          (window as Window & { copied?: string }).copied = text;
        },
      },
    });
  });
  await assistant.getByRole('button', { name: 'Copy suggestion' }).click();
  await expect(assistant.getByRole('status').filter({ hasText: 'Suggestion copied.' })).toBeVisible();
  expect(await page.evaluate(() => (window as Window & { copied?: string }).copied)).toBe(
    'A reviewable suggestion, not a canon edit.',
  );
  const sent = requests.find((item) => item.path === '/api/assistant')?.body as Record<string, unknown>;
  expect(sent).toEqual({
    question: 'What questions should I ask about this draft?',
    context: exactPreview,
    consent: true,
    profile: 'openai',
    expectedModel: 'openai-test-model',
  });
  expect(String(sent.context).length).toBeLessThanOrEqual(6500);
  expect(await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'))).toBe(before);
  await expect(consent).not.toBeChecked();
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.keyboard.press('Escape');
  await expect(assistant).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await page.keyboard.press('Escape');
  await expect(assistant).toHaveCount(0);
  await expect(launch).toBeFocused();
  await expect(editor.getByLabel(/Entry name/)).toHaveValue('An unfinished private draft');
  await expect(editor.getByLabel(/Story & notes/)).toHaveValue(notes);
  await expect(editor.getByLabel(/Aliases/)).toHaveValue('PRIVATE_ALIAS_NOT_SHARED');
  await editor.getByRole('button', { name: 'Create entry' }).click();
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const saved = JSON.parse(localStorage.getItem('mythos-codex.workspace.v1')!);
        return saved.entries.some(
          (entry: { title: string; body: string }) =>
            entry.title === 'An unfinished private draft' && entry.body.endsWith('PRIVATE_TAIL_NOT_SHARED'),
        );
      }),
    )
    .toBe(true);
});

test('keeps sensitive admin and search form values out of generic launchers', async ({ page }) => {
  const requests = await mockService(page, true);
  await page.goto('/#admin');
  await signInFromLanding(page);
  const slot = page
    .getByRole('region', { name: 'AI provider keys' })
    .locator('details')
    .filter({ hasText: 'Google · primary' });
  await slot.locator('summary').click();
  await slot.getByLabel('Gemini API key').fill('PRIVATE_UNSAVED_PROVIDER_KEY');
  await page.locator('.topbar').getByRole('button', { name: 'Ask AI — open assistant' }).click();
  let assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  const preview = assistant.getByLabel('Context text to be sent');
  await expect(preview).toHaveText('MYTHOS area: Admin console\nNo archive excerpt selected.');
  await expect(preview).not.toContainText('PRIVATE_UNSAVED_PROVIDER_KEY');
  await expect(preview).not.toContainText('private-account@example.invalid');
  await assistant.getByLabel('Your request').fill('What general checks should an administrator consider?');
  await assistant.getByRole('checkbox', { name: /I agree to send/ }).check();
  await assistant.getByRole('button', { name: 'Ask the assistant' }).click();
  await expect(assistant.getByLabel('Assistant suggestion')).toBeVisible();
  const sent = JSON.stringify(requests.find((item) => item.path === '/api/assistant')?.body);
  expect(sent).not.toContain('PRIVATE_UNSAVED_PROVIDER_KEY');
  expect(sent).not.toContain('private-account@example.invalid');
  page.once('dialog', (dialog) => dialog.accept());
  await assistant.getByRole('button', { name: 'Close dialog' }).click();
  await expect(slot.getByLabel('Gemini API key')).toHaveValue('PRIVATE_UNSAVED_PROVIDER_KEY');
  await page
    .locator('.topbar')
    .getByRole('button', { name: /Search your archive/ })
    .click();
  const search = page.getByRole('dialog', { name: 'Search your archive' });
  await search.getByRole('textbox', { name: 'Search archive' }).fill('PRIVATE_SEARCH_TERM');
  const searchLaunch = search.getByRole('button', { name: 'Ask AI — open assistant' });
  await searchLaunch.click();
  assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await expect(assistant.getByLabel('Context text to be sent')).not.toContainText('PRIVATE_SEARCH_TERM');
  await assistant.getByRole('button', { name: 'Close dialog' }).click();
  await expect(searchLaunch).toBeFocused();
  await expect(search.getByRole('textbox', { name: 'Search archive' })).toHaveValue('PRIVATE_SEARCH_TERM');
});

test('includes only the focused graph entry and filtered direct links, or a selected collection preview', async ({
  page,
}) => {
  const requests = await mockService(page);
  await page.goto('/#relationships');
  await signInFromLanding(page);
  await page.getByLabel('Focus entry').selectOption('el-01');
  await page.getByLabel('Relationship type').selectOption('guardian of');
  await page.getByRole('button', { name: 'Ask AI about these connections' }).click();
  let assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  let preview = assistant.getByLabel('Context text to be sent');
  await expect(preview).toContainText('Title: Elowen Veyr');
  await expect(preview).toContainText('guardian of (outgoing to The Astral Compass)');
  await expect(preview).not.toContainText('member of');
  await expect(preview).not.toContainText('The Gilded Order');
  await assistant.getByRole('button', { name: 'Explore these connections' }).click();
  await assistant.getByRole('checkbox', { name: /I agree to send/ }).check();
  const graphContext = await preview.textContent();
  await assistant.getByRole('button', { name: 'Ask the assistant' }).click();
  await expect(assistant.getByLabel('Assistant suggestion')).toBeVisible();
  expect(requests.find((item) => item.path === '/api/assistant')?.body).toMatchObject({
    context: graphContext,
  });
  page.once('dialog', (dialog) => dialog.accept());
  await assistant.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await page
    .getByRole('button', { name: /The Founding Legends/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Ask AI about this collection' }).click();
  assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  preview = assistant.getByLabel('Context text to be sent');
  await expect(preview).toContainText('Collection: The Founding Legends');
  await expect(preview).toContainText('Elowen Veyr · Character');
  await expect(preview).toContainText('The Astral Compass · Artifact');
  await expect(preview).not.toContainText(createSampleWorkspace().entries[0].body);
  await assistant.getByRole('checkbox', { name: /Include this collection/ }).uncheck();
  await expect(preview).toHaveText('MYTHOS area: Collections\nNo archive excerpt selected.');
  await assistant.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByTitle('Timeline', { exact: true }).click();
  await page.getByRole('button', { name: 'Ask AI about timelines' }).click();
  assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await expect(assistant.getByRole('button', { name: 'Explore a timeline' })).toBeVisible();
  await expect(assistant.getByLabel('Context text to be sent')).toHaveText(
    'MYTHOS area: Timeline\nNo archive excerpt selected.',
  );
});

test('requires fresh consent after a failed attempt as well as after success', async ({ page }) => {
  const requests = await mockService(page, false, { assistantFailures: 1 });
  await page.goto('/#overview');
  await signInFromLanding(page);
  await page.locator('.topbar').getByRole('button', { name: 'Ask AI — open assistant' }).click();
  const assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await assistant.getByLabel('Your request').fill('Suggest a worldbuilding question.');
  const consent = assistant.getByRole('checkbox', { name: /I agree to send/ });
  const send = assistant.getByRole('button', { name: 'Ask the assistant' });
  await consent.check();
  await send.click();
  await expect(assistant.getByRole('alert')).toContainText('provider quota and billing');
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  await consent.check();
  await send.click();
  await expect(assistant.getByLabel('Assistant suggestion')).toBeVisible();
  await expect(consent).not.toBeChecked();
  expect(requests.filter((item) => item.path === '/api/assistant')).toHaveLength(2);
});

test('refreshes a changed model and requires new consent before another submission', async ({ page }) => {
  const requests = await mockService(page, false, { modelChangedOnce: true });
  await page.goto('/#overview');
  await signInFromLanding(page);
  await page.locator('.topbar').getByRole('button', { name: 'Ask AI — open assistant' }).click();
  const assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await expect(assistant.getByText('Configured · gemini-test-primary', { exact: true })).toBeVisible();
  await assistant.getByLabel('Your request').fill('Suggest a worldbuilding question.');
  const consent = assistant.getByRole('checkbox', { name: /I agree to send/ });
  const send = assistant.getByRole('button', { name: 'Ask the assistant' });
  await consent.check();
  await send.click();
  await expect(assistant.getByRole('alert')).toContainText('selected AI model changed');
  await expect(
    assistant.getByText('Configured · gemini-test-primary-updated', { exact: true }),
  ).toBeVisible();
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  expect(requests.filter((item) => item.path === '/api/assistant')).toHaveLength(1);
  await consent.check();
  await send.click();
  await expect(assistant.getByLabel('Assistant suggestion')).toBeVisible();
  expect(requests.filter((item) => item.path === '/api/assistant').map((item) => item.body)).toMatchObject([
    { expectedModel: 'gemini-test-primary' },
    { expectedModel: 'gemini-test-primary-updated' },
  ]);
});

test('does not show an in-flight reply in a newly opened assistant after closing it', async ({ page }) => {
  const requests = await mockService(page, false, { assistantDelayMs: 1200 });
  await page.goto('/#overview');
  await signInFromLanding(page);
  const launch = page.locator('.topbar').getByRole('button', { name: 'Ask AI — open assistant' });
  await launch.click();
  let assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await assistant.getByLabel('Your request').fill('An in-flight question.');
  await assistant.getByRole('checkbox', { name: /I agree to send/ }).check();
  const response = page.waitForResponse(
    (item) => item.url().endsWith('/api/assistant') && item.request().method() === 'POST',
  );
  await assistant.getByRole('button', { name: 'Ask the assistant' }).click();
  await expect.poll(() => requests.filter((item) => item.path === '/api/assistant').length).toBe(1);
  let confirmation = '';
  page.once('dialog', (dialog) => {
    confirmation = dialog.message();
    void dialog.accept();
  });
  await assistant.getByRole('button', { name: 'Close dialog' }).click();
  expect(confirmation).toContain('cannot stop content already sent');
  await launch.click();
  assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await response;
  await expect(assistant.getByLabel('Assistant suggestion')).toHaveCount(0);
  await expect(assistant.getByLabel('Your request')).toHaveValue('');
  await expect(assistant.getByRole('checkbox', { name: /I agree to send/ })).not.toBeChecked();
});

test('clears an assistant excerpt on account change without discarding an unsaved editor', async ({
  page,
}) => {
  await mockService(page);
  await page.goto('/#all');
  await signInFromLanding(page);
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog', { name: 'Create an entry' });
  await editor.getByLabel(/Entry name/).fill('Private draft across sign-out');
  await editor.getByRole('button', { name: 'Ask AI about draft — current editor' }).click();
  let assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await expect(assistant.getByLabel('Context text to be sent')).toContainText(
    'Private draft across sign-out',
  );
  await page.evaluate(() => {
    const channel = new BroadcastChannel('sb-cloud-test-auth-token');
    channel.postMessage({ event: 'SIGNED_OUT', session: null });
    setTimeout(() => channel.close(), 100);
  });
  await expect(assistant).toHaveCount(0);
  await expect(editor.getByLabel(/Entry name/)).toHaveValue('Private draft across sign-out');
  await editor.getByRole('button', { name: 'Ask AI about draft — current editor' }).click();
  assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await expect(assistant.getByText('Sign in under Settings to use AI assistance.')).toBeVisible();
  await expect(assistant.getByRole('checkbox', { name: /I agree to send/ })).not.toBeChecked();
  await expect(assistant.getByLabel('Assistant suggestion')).toHaveCount(0);
});

test('keeps launcher, nested dialogs and contextual previews accessible at narrow widths', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await mockService(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/#relationships');
  await signInFromLanding(page);
  await expect(
    page.locator('.topbar').getByRole('button', { name: 'Ask AI — open assistant' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Ask AI about these connections' }).click();
  let assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await expect(assistant.getByLabel('Context text to be sent')).toBeVisible();
  await assistant.getByRole('button', { name: 'Close dialog' }).focus();
  await page.keyboard.press('Shift+Tab');
  expect(await assistant.evaluate((dialog) => dialog.contains(document.activeElement))).toBe(true);
  await wcag(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await assistant.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
  await assistant.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog', { name: 'Create an entry' });
  await editor.getByRole('button', { name: 'Ask AI about draft — current editor' }).click();
  assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await wcag(page);
  expect(await assistant.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
  await assistant.getByRole('button', { name: 'Close dialog' }).click();
  await expect(editor.getByRole('button', { name: 'Ask AI about draft — current editor' })).toBeFocused();
  await editor.getByRole('button', { name: 'Close dialog' }).click();
  await page.setViewportSize({ width: 800, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(
    page.locator('.topbar').getByRole('button', { name: 'Ask AI — open assistant' }),
  ).toBeVisible();
});

test('ignores a late response after the selected assistant-page excerpt changes', async ({ page }) => {
  const requests = await mockService(page, false, { assistantDelayMs: 1200 });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  const selection = page.getByLabel('Optional entry excerpt');
  await selection.selectOption({ label: 'Elowen Veyr · Character' });
  await page.getByLabel('Your request').fill('Summarize this entry.');
  const consent = page.getByRole('checkbox', { name: /I agree to send/ });
  await consent.check();
  const firstResponse = page.waitForResponse(
    (item) => item.url().endsWith('/api/assistant') && item.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Ask the assistant' }).click();
  await expect.poll(() => requests.filter((item) => item.path === '/api/assistant').length).toBe(1);
  await selection.selectOption({ label: 'The Astral Compass · Artifact' });
  await expect(page.getByLabel('Context text to be sent')).toContainText('Title: The Astral Compass');
  await firstResponse;
  await expect(page.getByLabel('Assistant suggestion')).toHaveCount(0);
  await expect(consent).not.toBeChecked();
  await consent.check();
  await page.getByRole('button', { name: 'Ask the assistant' }).click();
  await expect(page.getByLabel('Assistant suggestion')).toBeVisible();
  const bodies = requests
    .filter((item) => item.path === '/api/assistant')
    .map((item) => item.body as { context: string });
  expect(bodies[0].context).toContain('Title: Elowen Veyr');
  expect(bodies[1].context).toContain('Title: The Astral Compass');
});

test('offers an explicit entry-detail excerpt and restores focus to its launcher', async ({ page }) => {
  const requests = await mockService(page);
  await page.goto('/#all');
  await signInFromLanding(page);
  await page.locator('.entry-card-main').filter({ hasText: 'Elowen Veyr' }).click();
  const detail = page.getByRole('dialog', { name: 'Elowen Veyr' });
  const launch = detail.getByRole('button', { name: 'Ask AI about entry — selected entry' });
  await launch.click();
  const assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await expect(assistant.getByLabel('Context text to be sent')).toContainText('Title: Elowen Veyr');
  await expect(assistant.getByLabel('Context text to be sent')).not.toContainText(
    'Title: The Astral Compass',
  );
  await assistant.getByRole('button', { name: 'Close dialog' }).click();
  await expect(launch).toBeFocused();
  expect(requests.filter((item) => item.path === '/api/assistant')).toHaveLength(0);
});

test('keeps the contextual assistant readable in the light palette at 320 pixels', async ({ page }) => {
  await mockService(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addInitScript(({ key, appearance }) => localStorage.setItem(key, JSON.stringify(appearance)), {
    key: APPEARANCE_STORAGE_KEY,
    appearance: { ...DEFAULT_APPEARANCE, colors: APPEARANCE_PRESETS[4].colors },
  });
  await page.goto('/#collections');
  await signInFromLanding(page);
  await page
    .getByRole('button', { name: /The Founding Legends/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Ask AI about this collection' }).click();
  const assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await expect(assistant.getByRole('radio', { name: /Gemini Primary/ })).toBeEnabled();
  await wcag(page);
  expect(await assistant.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('offers a private, keyboard-accessible welcome launcher without reading account fields', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const requests = await mockService(page);
  await page.goto('/');
  const email = page.getByLabel('Email address');
  const password = page.getByLabel('Password', { exact: true });
  await email.fill('private-welcome@example.invalid');
  await password.fill('private-welcome-password');
  const launcher = page.locator('.landing-nav').getByRole('button', { name: 'Ask AI — open assistant' });
  await expect(launcher).toBeVisible();
  const rect = await launcher.boundingBox();
  expect(rect && rect.x >= 0 && rect.x + rect.width <= 320).toBe(true);
  await launcher.focus();
  await page.keyboard.press('Enter');
  const assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await expect(assistant.getByLabel('Context text to be sent')).toHaveText(
    'MYTHOS area: Welcome\nNo archive excerpt selected.',
  );
  await expect(assistant.getByRole('button', { name: 'Start a world' })).toBeVisible();
  await expect(assistant.getByLabel('Your request')).toHaveValue('');
  await expect(
    assistant.getByText('Sign in to a confirmed MYTHOS account to use AI assistance.'),
  ).toBeVisible();
  await expect(assistant.getByRole('checkbox', { name: /I agree to send/ })).toBeDisabled();
  await expect(assistant).not.toContainText('private-welcome');
  await wcag(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(assistant).toHaveCount(0);
  await expect(launcher).toBeFocused();
  await expect(email).toHaveValue('private-welcome@example.invalid');
  await expect(password).toHaveValue('private-welcome-password');
  expect(requests.filter((item) => item.path.startsWith('/api/assistant'))).toHaveLength(0);
});

test('keeps recovery secrets out of an explicitly consented assistant request', async ({ page }) => {
  const requests = await mockService(page);
  await page.goto(
    '/#access_token=mock.header.signature&refresh_token=mock-refresh&expires_in=3600&token_type=bearer&type=recovery',
  );
  await expect(page.getByRole('heading', { name: 'Choose a new password.' })).toBeVisible();
  const password = page.getByLabel('New password');
  await password.fill('recovery-password-never-for-ai');
  const launcher = page.locator('.recovery-screen').getByRole('button', { name: 'Ask AI — open assistant' });
  await launcher.click();
  const assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  const context = 'MYTHOS area: Account recovery\nNo archive excerpt selected.';
  await expect(assistant.getByLabel('Context text to be sent')).toHaveText(context);
  await expect(assistant).not.toContainText('recovery-password-never-for-ai');
  await assistant.getByRole('button', { name: 'Recovery safety' }).click();
  const question = 'What are general account recovery safety practices? Do not ask for credentials.';
  await expect(assistant.getByLabel('Your request')).toHaveValue(question);
  const consent = assistant.getByRole('checkbox', { name: /I agree to send/ });
  await expect(consent).toBeEnabled();
  expect(requests.filter((item) => item.path === '/api/assistant')).toHaveLength(0);
  await consent.check();
  await assistant.getByRole('button', { name: 'Ask the assistant' }).click();
  await expect(assistant.getByLabel('Assistant suggestion')).toBeVisible();
  const body = requests.find((item) => item.path === '/api/assistant')?.body;
  expect(body).toEqual({
    question,
    context,
    consent: true,
    profile: 'gemini-primary',
    expectedModel: 'gemini-test-primary',
  });
  expect(JSON.stringify(body)).not.toMatch(/recovery-password-never-for-ai|mock-refresh|mock\.header/);
  page.once('dialog', (dialog) => void dialog.accept());
  await assistant.getByRole('button', { name: 'Close dialog' }).click();
  await expect(launcher).toBeFocused();
  await expect(password).toHaveValue('recovery-password-never-for-ai');
});

test('keeps a shared reader and its link private while offering an authenticated general assistant', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const requests = await mockService(page);
  await page.goto('/');
  await signInFromLanding(page);
  await expect(page.locator('.topbar')).toBeVisible();
  const firstShare = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const secondShare = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  await page.goto(`/#share/${firstShare}`);
  await expect(page.getByRole('heading', { name: 'A shared world' })).toBeVisible();
  const search = page.getByLabel('Search shared entries');
  await search.fill('Elowen');
  const launcher = page.locator('.shared-header').getByRole('button', { name: 'Ask AI — open assistant' });
  await expect(launcher).toBeVisible();
  const rect = await launcher.boundingBox();
  expect(rect && rect.x >= 0 && rect.x + rect.width <= 320).toBe(true);
  await launcher.click();
  let assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  const context = 'MYTHOS area: Shared archive\nNo archive excerpt selected.';
  await expect(assistant.getByLabel('Context text to be sent')).toHaveText(context);
  await expect(assistant).not.toContainText('Elowen');
  await expect(assistant.getByRole('button', { name: 'Reading questions' })).toBeVisible();
  await wcag(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const question = 'How can I explore a fictional world as a reader?';
  await assistant.getByLabel('Your request').fill(question);
  const consent = assistant.getByRole('checkbox', { name: /I agree to send/ });
  await expect(consent).toBeEnabled();
  expect(requests.filter((item) => item.path === '/api/assistant')).toHaveLength(0);
  await consent.check();
  await assistant.getByRole('button', { name: 'Ask the assistant' }).click();
  await expect(assistant.getByLabel('Assistant suggestion')).toBeVisible();
  const body = requests.find((item) => item.path === '/api/assistant')?.body;
  expect(body).toEqual({
    question,
    context,
    consent: true,
    profile: 'gemini-primary',
    expectedModel: 'gemini-test-primary',
  });
  expect(JSON.stringify(body)).not.toMatch(/Elowen|bbbbbbbb|mock\.header/);
  page.once('dialog', (dialog) => void dialog.accept());
  await assistant.getByRole('button', { name: 'Close dialog' }).click();
  await expect(launcher).toBeFocused();
  await expect(search).toHaveValue('Elowen');

  await launcher.click();
  assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await assistant.getByLabel('Your request').fill('Temporary question for the first share');
  await page.evaluate((token) => {
    window.location.hash = `share/${token}`;
  }, secondShare);
  await expect(assistant).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'A shared world' })).toBeVisible();
  await page.evaluate((token) => {
    window.location.hash = `share/${token}`;
  }, firstShare);
  await expect(page.getByRole('heading', { name: 'A shared world' })).toBeVisible();
  await launcher.click();
  assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await expect(assistant.getByLabel('Your request')).toHaveValue('');
  await assistant.getByLabel('Your request').fill('Temporary question for the signed-in account');
  await page.evaluate(() => {
    const channel = new BroadcastChannel('sb-cloud-test-auth-token');
    channel.postMessage({ event: 'SIGNED_OUT', session: null });
    setTimeout(() => channel.close(), 100);
  });
  await expect(assistant).toHaveCount(0);
  await expect(search).toHaveValue('Elowen');
  await launcher.click();
  assistant = page.getByRole('dialog', { name: 'Ask the assistant' });
  await expect(assistant.getByLabel('Your request')).toHaveValue('');
  await expect(
    assistant.getByText('Sign in to a confirmed MYTHOS account in another tab to use AI here.'),
  ).toBeVisible();
  await expect(assistant.getByRole('checkbox', { name: /I agree to send/ })).toBeDisabled();
});
