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
    assistantFailureOn?: number;
    accountLimit?: number;
    modelChangedOnce?: boolean;
    geminiConfigured?: boolean;
    manyAccounts?: boolean;
    accountConflictOnce?: boolean;
    changedAccount?: boolean;
    auditPages?: boolean;
    assistantAnswer?:
      | string
      | ((body: { profile: string; expectedModel: string; question: string; context: string }) => string);
  } = {},
) {
  const requests: Array<{ path: string; body: unknown }> = [];
  let assistantFailures = options.assistantFailures ?? 0;
  let assistantPosts = 0;
  let modelChangedOnce = options.modelChangedOnce ?? false;
  let primaryModel = 'gemini-test-primary';
  let expired = 2;
  let aiEnabled = true;
  let accountLimit = options.accountLimit ?? 10;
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
  let accountConflictOnce = options.accountConflictOnce ?? false;
  let staleUsers = 2;
  let staleDays = 1;
  type MockAccount = {
    id: string;
    email: string | null;
    created_at: string;
    confirmed: boolean;
    last_sign_in_at: string | null;
    suspended: boolean;
    banned_until: string | null;
    protected: boolean;
    ban_source: 'none' | 'console' | 'external' | 'changed';
  };
  const roster: MockAccount[] = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'private-account@example.invalid',
      created_at: now,
      confirmed: true,
      last_sign_in_at: null,
      suspended: options.changedAccount ?? false,
      banned_until: options.changedAccount ? '2126-12-21T12:00:00.000Z' : null,
      protected: false,
      ban_source: options.changedAccount ? 'changed' : 'none',
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      email: 'outside@example.invalid',
      created_at: now,
      confirmed: false,
      last_sign_in_at: null,
      suspended: true,
      banned_until: '2126-12-21T12:00:00.000Z',
      protected: false,
      ban_source: 'external',
    },
    {
      id: account.id,
      email: account.email,
      created_at: now,
      confirmed: true,
      last_sign_in_at: now,
      suspended: false,
      banned_until: null,
      protected: true,
      ban_source: 'none',
    },
    ...(options.manyAccounts
      ? Array.from({ length: 30 }, (_, index): MockAccount => ({
          id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
          email: `older-${String(index + 1).padStart(2, '0')}@example.invalid`,
          created_at: now,
          confirmed: true,
          last_sign_in_at: null,
          suspended: false,
          banned_until: null,
          protected: false,
          ban_source: 'none',
        }))
      : []),
  ];
  type MockAudit = {
    id: number;
    action: string;
    affected: number;
    created_at: string;
    actor_email: string | null;
    target_user_id: string | null;
    target_email: string | null;
    details: object;
  };
  let nextAuditId = options.auditPages ? 30 : 0;
  const audit: MockAudit[] = options.auditPages
    ? Array.from({ length: 30 }, (_, index) => ({
        id: 30 - index,
        action: 'pause_ai_requests',
        affected: 1,
        created_at: now,
        actor_email: account.email,
        target_user_id: null,
        target_email: null,
        details: {},
      }))
    : [];
  function record(action: string, affected: number, target?: MockAccount, details: object = {}) {
    audit.unshift({
      id: ++nextAuditId,
      action,
      affected,
      created_at: now,
      actor_email: account.email,
      target_user_id: target?.id ?? null,
      target_email: target?.email ?? null,
      details,
    });
  }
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
    if (url.pathname === '/rest/v1/rpc/mythos_admin_search_accounts') {
      if (!isAdmin) return json({ code: '42501', message: 'Administrator access denied' }, 403);
      const { p_query, p_status, p_offset } = body as { p_query: string; p_status: string; p_offset: number };
      const matching = roster.filter(
        (item) =>
          (item.email || '').toLowerCase().includes(p_query.toLowerCase()) &&
          (p_status === 'all' ||
            (p_status === 'confirmed' && item.confirmed) ||
            (p_status === 'unconfirmed' && !item.confirmed) ||
            (p_status === 'suspended' && item.suspended)),
      );
      return json({
        items: matching.slice(p_offset, p_offset + 25),
        has_more: matching.length > p_offset + 25,
      });
    }
    if (url.pathname === '/rest/v1/rpc/mythos_admin_set_account_suspended') {
      if (!isAdmin) return json({ code: '42501', message: 'Administrator access denied' }, 403);
      if (accountConflictOnce) {
        accountConflictOnce = false;
        return json({ code: '40001', message: 'State changed' }, 409);
      }
      const change = body as { p_user_id: string; p_expected_email: string | null; p_suspended: boolean };
      const target = roster.find((item) => item.id === change.p_user_id);
      if (
        !target ||
        target.protected ||
        target.email !== change.p_expected_email ||
        ['external', 'changed'].includes(target.ban_source)
      )
        return json({ code: '40001', message: 'State changed' }, 409);
      target.suspended = change.p_suspended;
      target.ban_source = change.p_suspended ? 'console' : 'none';
      target.banned_until = change.p_suspended ? '2126-12-21T12:00:00.000Z' : null;
      record(change.p_suspended ? 'suspend_account' : 'reactivate_account', 1, target);
      return json({ changed: true, suspended: target.suspended, banned_until: target.banned_until });
    }
    if (url.pathname === '/rest/v1/rpc/mythos_admin_release_suspension_record') {
      if (!isAdmin) return json({ code: '42501', message: 'Administrator access denied' }, 403);
      const change = body as { p_user_id: string; p_expected_email: string | null };
      const target = roster.find((item) => item.id === change.p_user_id);
      if (
        !target ||
        target.protected ||
        target.email !== change.p_expected_email ||
        target.ban_source !== 'changed'
      )
        return json({ code: '40001', message: 'State changed' }, 409);
      target.ban_source = target.suspended ? 'external' : 'none';
      record('release_suspension_record', 1, target);
      return json(true);
    }
    if (url.pathname === '/rest/v1/rpc/mythos_admin_diagnostics') {
      if (!isAdmin) return json({ code: '42501', message: 'Administrator access denied' }, 403);
      return json({
        generated_at: now,
        suspended_accounts: roster.filter((item) => item.suspended).length,
        recent_signins: 1,
        revisions: 17,
        saved_views: 4,
        shares_expiring_7d: 1,
        stale_ai_user_rows: staleUsers,
        stale_ai_day_rows: staleDays,
        archive_storage_bytes: 2048,
        history: Array.from({ length: 14 }, (_, index) => ({
          day: `2026-12-${String(index + 8).padStart(2, '0')}`,
          accounts: index === 13 ? 2 : 0,
          archives: index === 12 ? 1 : 0,
          ai_claims: index === 13 ? 3 : 0,
        })),
      });
    }
    if (url.pathname === '/rest/v1/rpc/mythos_admin_cleanup_stale_ai_usage') {
      if (!isAdmin) return json({ code: '42501', message: 'Administrator access denied' }, 403);
      const removed = { user_rows: staleUsers, day_rows: staleDays };
      staleUsers = 0;
      staleDays = 0;
      record('cleanup_stale_ai_usage', removed.user_rows + removed.day_rows, undefined, removed);
      return json(removed);
    }
    if (url.pathname === '/rest/v1/rpc/mythos_admin_audit_history') {
      if (!isAdmin) return json({ code: '42501', message: 'Administrator access denied' }, 403);
      const { p_before, p_category } = body as { p_before: number | null; p_category: string };
      const filtered = audit.filter(
        (item) =>
          (p_before === null || item.id < p_before) &&
          (p_category === 'all' ||
            (p_category === 'accounts' &&
              ['suspend_account', 'reactivate_account', 'release_suspension_record'].includes(item.action)) ||
            (p_category === 'maintenance' &&
              ['cleanup_expired_shares', 'cleanup_stale_ai_usage'].includes(item.action)) ||
            (p_category === 'ai' && item.action.includes('ai'))),
      );
      const items = filtered.slice(0, 25);
      return json({ items, next_before: filtered.length > 25 ? items[items.length - 1].id : null });
    }
    if (url.pathname === '/rest/v1/rpc/mythos_admin_cleanup_expired_shares') {
      if (!isAdmin) return json({ code: '42501', message: 'Administrator access denied' }, 403);
      const removed = expired;
      expired = 0;
      record('cleanup_expired_shares', removed);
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
    const body = route.request().postDataJSON() as {
      profile: string;
      expectedModel: string;
      question: string;
      context: string;
    };
    requests.push({ path: '/api/assistant', body });
    assistantPosts += 1;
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
    if (assistantFailures > 0 || options.assistantFailureOn === assistantPosts) {
      assistantFailures = Math.max(0, assistantFailures - 1);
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
        answer:
          typeof options.assistantAnswer === 'function'
            ? options.assistantAnswer(body)
            : (options.assistantAnswer ?? 'A reviewable suggestion, not a canon edit.'),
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
  await page.getByText('View 14-day usage trends').click();
  await expect(page.getByRole('region', { name: 'Daily usage trends' })).toBeVisible();
  await wcag(page);
  await page.getByText('View 14-day usage trends').click();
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

test('compares only chosen entries with optional notes and renewed consent', async ({ page }) => {
  const requests = await mockService(page);
  await page.goto('/#assistant');
  await signInFromLanding(page);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1')))
    .not.toBeNull();
  const before = await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'));
  const review = page.getByRole('region', { name: 'Compare selected entries' });
  await review.getByRole('button', { name: 'Set up comparison' }).click();
  const picker = review.getByRole('group', { name: 'Select entries to compare' });
  await picker.getByLabel(/Elowen Veyr/).check();
  await picker.getByLabel(/The Astral Compass/).check();
  const preview = review.getByRole('region', { name: 'Context text to be sent' });
  await expect(preview).toContainText('Title: Elowen Veyr');
  await expect(preview).toContainText('Title: The Astral Compass');
  await expect(preview).not.toContainText('Once a scholar of the royal court');
  await expect(preview).not.toContainText('Kael Ashborne');
  await expect(preview).toContainText('guardian of');
  const consent = review.getByRole('checkbox', { name: /I agree to send/ });
  await expect(consent).toBeEnabled();
  await consent.check();
  await review.getByLabel(/Include up to the first 600/).check();
  await expect(consent).not.toBeChecked();
  await expect(preview).toContainText('Once a scholar of the royal court');
  await expect(review.getByRole('button', { name: 'Ask the assistant' })).toBeDisabled();
  await consent.check();
  await review.getByRole('button', { name: 'Ask the assistant' }).click();
  await expect(review.getByLabel('Assistant suggestion')).toContainText('reviewable suggestion');
  const sent = requests.find((item) => item.path === '/api/assistant')?.body as {
    context: string;
    consent: boolean;
  };
  expect(sent.context).toContain('Title: Elowen Veyr');
  expect(sent.context).toContain('Title: The Astral Compass');
  expect(sent.context).not.toContain('Kael Ashborne');
  expect(sent.consent).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem('mythos-codex.workspace.v1'))).toBe(before);
  await page.setViewportSize({ width: 320, height: 800 });
  await wcag(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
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

test('lets an administrator search all accounts and review policy changes before applying them', async ({
  page,
}) => {
  const requests = await mockService(page, true);
  await page.goto('/#admin');
  await signInFromLanding(page);
  await expect(page.getByRole('heading', { name: 'Model control' })).toBeVisible();
  await expect(page.getByLabel('AI request claims by day').locator('li')).toHaveCount(7);
  await page.getByLabel('Search accounts').fill('no-such-account');
  await expect(page.getByText('No accounts match these filters.')).toBeVisible();
  await page.getByLabel('Search accounts').clear();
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

test('searches beyond recent accounts and confirms suspension and reactivation without exposing private lore', async ({
  page,
}) => {
  const requests = await mockService(page, true, { manyAccounts: true });
  await page.goto('/#admin');
  await signInFromLanding(page);
  const accounts = page.getByRole('region', { name: 'Account management' });
  await expect(accounts.getByText('private-account@example.invalid')).toBeVisible();
  const protectedRow = accounts.getByRole('row').filter({ hasText: account.email });
  await expect(protectedRow.getByText('Protected administrator')).toBeVisible();
  await expect(protectedRow.getByRole('button')).toHaveCount(0);
  const externalRow = accounts.getByRole('row').filter({ hasText: 'outside@example.invalid' });
  await expect(externalRow.getByText('Suspended outside console')).toBeVisible();
  await expect(externalRow.getByRole('button')).toHaveCount(0);
  await accounts.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(accounts.getByText('older-30@example.invalid')).toBeVisible();
  await accounts.getByLabel('Search accounts').fill('older-30');
  await expect(accounts.getByText('older-30@example.invalid')).toBeVisible();
  expect(
    requests.some(
      (request) =>
        request.path.endsWith('mythos_admin_search_accounts') &&
        (request.body as { p_query?: string }).p_query === 'older-30',
    ),
  ).toBe(true);
  await accounts.getByLabel('Search accounts').fill('private-account');
  const suspend = accounts.getByRole('button', { name: 'Suspend private-account@example.invalid' });
  await expect(suspend).toBeVisible();
  let message = '';
  page.once('dialog', (dialog) => {
    message = dialog.message();
    void dialog.dismiss();
  });
  await suspend.click();
  expect(message).toContain('public links and local copies remain available');
  expect(
    requests.filter((request) => request.path.endsWith('mythos_admin_set_account_suspended')),
  ).toHaveLength(0);
  page.once('dialog', (dialog) => dialog.accept());
  await suspend.click();
  await expect(accounts.getByText('private-account@example.invalid was suspended.')).toBeVisible();
  await expect(
    accounts.getByRole('button', { name: 'Reactivate private-account@example.invalid' }),
  ).toBeVisible();
  expect(
    requests.find((request) => request.path.endsWith('mythos_admin_set_account_suspended'))?.body,
  ).toEqual({
    p_user_id: '11111111-1111-4111-8111-111111111111',
    p_expected_email: 'private-account@example.invalid',
    p_suspended: true,
  });
  const audit = page.getByRole('region', { name: 'Audit history' });
  await audit.getByLabel('Activity category').selectOption('accounts');
  await expect(audit.getByText('Suspended account')).toBeVisible();
  await expect(audit.getByText('Account: private-account@example.invalid')).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await accounts.getByRole('button', { name: 'Reactivate private-account@example.invalid' }).click();
  await expect(accounts.getByText('private-account@example.invalid was reactivated.')).toBeVisible();
  await expect(audit.getByText('Reactivated account')).toBeVisible();
  await expect(
    accounts.getByRole('button', { name: 'Suspend private-account@example.invalid' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Prepare this snapshot for review' }).click();
  const preview = page.getByLabel('Information to be sent');
  await expect(preview).not.toContainText('private-account@example.invalid');
  await expect(preview).not.toContainText('11111111-1111-4111-8111-111111111111');
});

test('fails closed when an account changes after review', async ({ page }) => {
  const requests = await mockService(page, true, { accountConflictOnce: true });
  await page.goto('/#admin');
  await signInFromLanding(page);
  const accounts = page.getByRole('region', { name: 'Account management' });
  const suspend = accounts.getByRole('button', { name: 'Suspend private-account@example.invalid' });
  await expect(suspend).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await suspend.click();
  await expect(accounts.getByRole('alert')).toContainText('changed elsewhere');
  await expect(
    accounts.getByRole('button', { name: 'Reactivate private-account@example.invalid' }),
  ).toHaveCount(0);
  expect(
    requests.filter((request) => request.path.endsWith('mythos_admin_set_account_suspended')),
  ).toHaveLength(1);
});

test('can release a changed console record without clearing an external ban', async ({ page }) => {
  const requests = await mockService(page, true, { changedAccount: true });
  await page.goto('/#admin');
  await signInFromLanding(page);
  const accounts = page.getByRole('region', { name: 'Account management' });
  const row = accounts.getByRole('row').filter({ hasText: 'private-account@example.invalid' });
  await expect(row.getByText('Ban changed outside console')).toBeVisible();
  await expect(row.getByRole('button', { name: /Reactivate/ })).toHaveCount(0);
  const release = row.getByRole('button', {
    name: 'Release suspension record for private-account@example.invalid',
  });
  page.once('dialog', (dialog) => dialog.dismiss());
  await release.click();
  expect(
    requests.filter((request) => request.path.endsWith('mythos_admin_release_suspension_record')),
  ).toHaveLength(0);
  let message = '';
  page.once('dialog', (dialog) => {
    message = dialog.message();
    void dialog.accept();
  });
  await release.click();
  expect(message).toContain('does not change their Supabase Auth ban');
  await expect(
    accounts.getByText(
      'Released the console suspension record for private-account@example.invalid; its Auth ban was not changed.',
    ),
  ).toBeVisible();
  await expect(row.getByText('Suspended outside console')).toBeVisible();
  await expect(row.getByRole('button')).toHaveCount(0);
  const audit = page.getByRole('region', { name: 'Audit history' });
  await audit.getByLabel('Activity category').selectOption('accounts');
  await expect(audit.getByText('Released console suspension record')).toBeVisible();
});

test('shows aggregate daily trends, confirms retention cleanup, and filters the audit trail', async ({
  page,
}) => {
  const requests = await mockService(page, true);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#admin');
  await signInFromLanding(page);
  const diagnostics = page.getByRole('region', { name: 'Diagnostics & trends' });
  await expect(diagnostics.getByText('2 KiB')).toBeVisible();
  await diagnostics.getByText('View 14-day usage trends').click();
  const trends = diagnostics.getByRole('region', { name: 'Daily usage trends' });
  await expect(trends.getByRole('row')).toHaveCount(15);
  await expect(trends).not.toContainText('private-account@example.invalid');
  const clean = diagnostics.getByRole('button', { name: 'Clean old usage' });
  await expect(clean).toBeEnabled();
  page.once('dialog', (dialog) => dialog.dismiss());
  await clean.click();
  expect(
    requests.filter((request) => request.path.endsWith('mythos_admin_cleanup_stale_ai_usage')),
  ).toHaveLength(0);
  page.once('dialog', (dialog) => dialog.accept());
  await clean.click();
  await expect(diagnostics.getByText('Removed 2 account usage rows and 1 daily budget row.')).toBeVisible();
  await expect(clean).toBeDisabled();
  const audit = page.getByRole('region', { name: 'Audit history' });
  await audit.getByLabel('Activity category').selectOption('maintenance');
  await expect(audit.getByText('Removed 3 old usage rows')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await wcag(page);
});

test('loads older audit activity with a cursor', async ({ page }) => {
  const requests = await mockService(page, true, { auditPages: true });
  await page.goto('/#admin');
  await signInFromLanding(page);
  const audit = page.getByRole('region', { name: 'Audit history' });
  await audit.getByLabel('Activity category').selectOption('ai');
  await expect(audit.locator('.admin-audit li')).toHaveCount(25);
  await audit.getByRole('button', { name: 'Load older activity' }).click();
  await expect(audit.locator('.admin-audit li')).toHaveCount(30);
  expect(
    requests
      .filter((request) => request.path.endsWith('mythos_admin_audit_history'))
      .some((request) => (request.body as { p_before: number | null }).p_before !== null),
  ).toBe(true);
  await expect(audit.getByRole('button', { name: 'Load older activity' })).toHaveCount(0);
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

const aiEntries = (entries: Record<string, unknown>[]) => JSON.stringify({ entries });
const workspaceKey = 'mythos-codex.workspace.v1';

async function openAiEntryStudio(page: Page) {
  await page.getByRole('button', { name: 'Create & complete entries' }).click();
  const studio = page.getByRole('dialog', { name: 'Create & complete entries' });
  await expect(studio.getByLabel('AI model')).toContainText('gemini-test-primary');
  return studio;
}

test('AI entry studio reviews selected new entries and binds consent to the exact plan', async ({ page }) => {
  const requests = await mockService(page, false, {
    assistantAnswer: aiEntries([
      {
        title: 'The Drowned Archive',
        type: 'World',
        summary: 'A library beneath the sea.',
        body: 'A city remembers.',
      },
      {
        title: 'The Wayfinder',
        type: 'Custom',
        customType: 'Deity',
        fields: [{ label: 'Domain', value: 'Lost roads' }],
        status: 'Canon',
        image: 'https://invalid.example/cover',
      },
    ]),
  });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  const studio = await openAiEntryStudio(page);
  await studio.getByLabel('Creative brief').fill('Create a sea library and the god of lost roads.');
  await studio.getByLabel('Number of entries').selectOption('2');
  const consent = studio.getByRole('checkbox', { name: /I agree to send/ });
  await consent.check();
  await studio.getByRole('radio', { name: /Automatically save/ }).check();
  await expect(consent).not.toBeChecked();
  await studio.getByRole('radio', { name: /Review first/ }).check();
  await expect(consent).not.toBeChecked();
  const exactPreview = await studio
    .getByRole('region', { name: 'Exact AI requests to be sent' })
    .textContent();
  expect(exactPreview).toContain('Create a sea library and the god of lost roads.');
  const before = await page.evaluate((key) => localStorage.getItem(key), workspaceKey);
  await consent.check();
  await studio.getByRole('button', { name: 'Generate entries' }).click();
  const results = studio.getByRole('region', { name: 'AI entry suggestions' });
  await expect(results.getByText('The Drowned Archive', { exact: false }).first()).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), workspaceKey)).toBe(before);
  await results.getByRole('checkbox', { name: /Add The Drowned Archive/ }).uncheck();
  await results.getByRole('button', { name: 'Apply selected suggestions' }).click();
  await expect(studio.getByRole('status').filter({ hasText: '1 new entry added as Draft' })).toBeVisible();
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), workspaceKey);
  const newEntry = stored.entries.find((entry: { title: string }) => entry.title === 'The Wayfinder');
  expect(newEntry).toMatchObject({
    type: 'Custom',
    customType: 'Deity',
    status: 'Draft',
    image: '',
    fields: [{ label: 'Domain', value: 'Lost roads' }],
  });
  expect(stored.entries.some((entry: { title: string }) => entry.title === 'The Drowned Archive')).toBe(
    false,
  );
  const sent = requests.find((item) => item.path === '/api/assistant')!.body as {
    question: string;
    context: string;
    expectedModel: string;
  };
  expect(sent.question).toContain('Create a sea library and the god of lost roads.');
  expect(sent.context).toBe('');
  expect(sent.expectedModel).toBe('gemini-test-primary');
});

test('AI entry studio automatically adds new drafts but skips existing and duplicate titles', async ({
  page,
}) => {
  await mockService(page, false, {
    assistantAnswer: aiEntries([
      { title: 'Elowen Veyr', type: 'Character', body: 'Do not create a duplicate.' },
      { title: 'The New Moon', type: 'Event', eventDate: 'Year 40', eventOrder: 40 },
      { title: 'the new moon', type: 'Event', eventDate: 'Duplicate' },
    ]),
  });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  const studio = await openAiEntryStudio(page);
  await studio.getByLabel('Creative brief').fill('Make three related entries.');
  await studio.getByLabel('Number of entries').selectOption('3');
  await studio.getByRole('radio', { name: /Automatically save/ }).check();
  await studio.getByRole('checkbox', { name: /I agree to send/ }).check();
  await studio.getByRole('button', { name: 'Generate entries' }).click();
  await expect(studio.getByRole('status').filter({ hasText: '2 entries were skipped' })).toBeVisible();
  await expect(studio.getByRole('region', { name: 'AI entry suggestions' })).toHaveCount(0);
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), workspaceKey);
  expect(
    stored.entries.filter((entry: { title: string }) => entry.title.toLowerCase() === 'the new moon'),
  ).toHaveLength(1);
  expect(stored.entries.find((entry: { title: string }) => entry.title === 'The New Moon')).toMatchObject({
    status: 'Draft',
    eventDate: 'Year 40',
    eventOrder: 40,
  });
  expect(stored.entries.filter((entry: { title: string }) => entry.title === 'Elowen Veyr')).toHaveLength(1);
});

test('AI entry studio reviews individual additions to a saved entry and keeps revision history', async ({
  page,
}) => {
  const requests = await mockService(page, false, {
    assistantAnswer: aiEntries([
      {
        title: 'A dangerous rewrite',
        summary: 'Replace the old summary',
        body: 'A new chapter begins.',
        fields: [{ label: 'Secret', value: 'A hidden star' }],
        tags: ['New tag'],
      },
    ]),
  });
  await page.goto('/#characters');
  await signInFromLanding(page);
  await page.locator('.entry-card-main').filter({ hasText: 'Elowen Veyr' }).click();
  const detail = page.getByRole('dialog', { name: 'Elowen Veyr' });
  const opener = detail.getByRole('button', { name: 'Complete with AI' });
  await opener.click();
  const studio = page.getByRole('dialog', { name: 'Create & complete entries' });
  await expect(studio.getByRole('radio', { name: 'Complete saved entries' })).toBeChecked();
  await expect(studio.getByRole('checkbox', { name: /Elowen Veyr/ })).toBeChecked();
  const preview = studio.getByRole('region', { name: 'Exact AI requests to be sent' });
  await expect(preview).toContainText('Elowen Veyr');
  await expect(preview).not.toContainText('The Astral Compass');
  await expect(preview).not.toContainText('/images/character.webp');
  const before = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), workspaceKey);
  const original = before.entries.find((entry: { id: string }) => entry.id === 'el-01');
  await studio.getByRole('checkbox', { name: /I agree to send/ }).check();
  await studio.getByRole('button', { name: 'Generate completions' }).click();
  const results = studio.getByRole('region', { name: 'AI entry suggestions' });
  await expect(results.getByRole('checkbox', { name: 'Append to story & notes' })).not.toBeChecked();
  await results.getByRole('checkbox', { name: 'Append to story & notes' }).check();
  await results.getByRole('checkbox', { name: 'Detail: Secret' }).uncheck();
  await results.getByRole('button', { name: 'Apply selected suggestions' }).click();
  const after = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), workspaceKey);
  const updated = after.entries.find((entry: { id: string }) => entry.id === 'el-01');
  expect(updated.title).toBe(original.title);
  expect(updated.summary).toBe(original.summary);
  expect(updated.body).toBe(`${original.body}\n\nA new chapter begins.`);
  expect(updated.fields).toEqual(original.fields);
  expect(updated.revisions[0].snapshot.body).toBe(original.body);
  expect(updated.status).toBe(original.status);
  const sent = requests.find((item) => item.path === '/api/assistant')!.body as { context: string };
  expect(sent.context).toContain('Elowen Veyr');
  expect(sent.context).not.toContain('/images/character.webp');
  await studio.getByRole('button', { name: 'Close dialog' }).click();
  await expect(opener).toBeFocused();
});

test('AI entry studio automatically fills a selected batch, stopping safely on provider failure', async ({
  page,
}) => {
  const requests = await mockService(page, false, {
    assistantFailureOn: 2,
    assistantAnswer: aiEntries([
      {
        body: 'Must not replace notes',
        summary: 'Must not replace description',
        fields: [{ label: 'AI detail', value: 'A new detail' }],
      },
    ]),
  });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  const studio = await openAiEntryStudio(page);
  await studio.getByRole('radio', { name: 'Complete saved entries' }).check();
  await studio.getByRole('checkbox', { name: /Elowen Veyr/ }).check();
  await studio.getByRole('checkbox', { name: /The Crownlands of Aether/ }).check();
  await studio.getByRole('radio', { name: /Automatically save/ }).check();
  const before = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), workspaceKey);
  await studio.getByRole('checkbox', { name: /I agree to send/ }).check();
  await studio.getByRole('button', { name: 'Generate completions' }).click();
  await expect(studio.getByRole('status').filter({ hasText: '1 change added to 1 entry' })).toBeVisible();
  await expect(studio.getByRole('alert')).toContainText('provider quota and billing');
  await expect(studio.getByRole('checkbox', { name: /Elowen Veyr/ })).not.toBeChecked();
  await expect(studio.getByRole('checkbox', { name: /The Crownlands of Aether/ })).toBeChecked();
  const after = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), workspaceKey);
  const original = before.entries.find((entry: { id: string }) => entry.id === 'el-01');
  const updated = after.entries.find((entry: { id: string }) => entry.id === 'el-01');
  expect(updated.summary).toBe(original.summary);
  expect(updated.body).toBe(original.body);
  expect(updated.fields).toContainEqual({ label: 'AI detail', value: 'A new detail' });
  expect(updated.revisions).toHaveLength(1);
  expect(after.entries.find((entry: { id: string }) => entry.id === 'world-01')).toEqual(
    before.entries.find((entry: { id: string }) => entry.id === 'world-01'),
  );
  const sent = requests
    .filter((item) => item.path === '/api/assistant')
    .map((item) => item.body as { context: string });
  expect(sent).toHaveLength(2);
  expect(sent[0].context).toContain('Elowen Veyr');
  expect(sent[0].context).not.toContain('The Crownlands of Aether');
  expect(sent[1].context).toContain('The Crownlands of Aether');
});

test('AI entry studio rejects malformed responses and reconsents after a model change', async ({ page }) => {
  const requests = await mockService(page, false, { modelChangedOnce: true, assistantAnswer: 'not JSON' });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  const studio = await openAiEntryStudio(page);
  await studio.getByLabel('Creative brief').fill('Create a character.');
  const before = await page.evaluate((key) => localStorage.getItem(key), workspaceKey);
  const consent = studio.getByRole('checkbox', { name: /I agree to send/ });
  await consent.check();
  await studio.getByRole('button', { name: 'Generate entries' }).click();
  await expect(studio.getByRole('alert')).toContainText('selected AI model changed');
  await expect(studio.getByLabel('AI model')).toContainText('gemini-test-primary-updated');
  await expect(consent).not.toBeChecked();
  await consent.check();
  await studio.getByRole('button', { name: 'Generate entries' }).click();
  await expect(studio.getByRole('alert')).toContainText('did not return valid entry data');
  await expect(consent).not.toBeChecked();
  expect(await page.evaluate((key) => localStorage.getItem(key), workspaceKey)).toBe(before);
  expect(requests.filter((item) => item.path === '/api/assistant')).toHaveLength(2);
});

test('AI entry studio does not apply a late automatic response after closing', async ({ page }) => {
  await mockService(page, false, {
    assistantDelayMs: 1200,
    assistantAnswer: aiEntries([{ title: 'Should not be saved', type: 'Lore' }]),
  });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  const studio = await openAiEntryStudio(page);
  await studio.getByLabel('Creative brief').fill('A secret story.');
  await studio.getByRole('radio', { name: /Automatically save/ }).check();
  await studio.getByRole('checkbox', { name: /I agree to send/ }).check();
  const sent = page.waitForRequest(
    (request) => request.url().endsWith('/api/assistant') && request.method() === 'POST',
  );
  await studio.getByRole('button', { name: 'Generate entries' }).click();
  await sent;
  page.once('dialog', (dialog) => dialog.accept());
  await studio.getByRole('button', { name: 'Close dialog' }).click();
  await expect(studio).toHaveCount(0);
  await page.waitForTimeout(1500);
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), workspaceKey);
  expect(stored.entries.some((entry: { title: string }) => entry.title === 'Should not be saved')).toBe(
    false,
  );
});

test('AI entry studio discards an in-flight automatic result when the account changes', async ({ page }) => {
  await mockService(page, false, {
    assistantDelayMs: 1200,
    assistantAnswer: aiEntries([{ title: 'Old account suggestion', type: 'Lore' }]),
  });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  const studio = await openAiEntryStudio(page);
  await studio.getByLabel('Creative brief').fill('A private idea.');
  await studio.getByRole('radio', { name: /Automatically save/ }).check();
  await studio.getByRole('checkbox', { name: /I agree to send/ }).check();
  const response = page.waitForResponse(
    (item) => item.url().endsWith('/api/assistant') && item.request().method() === 'POST',
  );
  const sent = page.waitForRequest(
    (request) => request.url().endsWith('/api/assistant') && request.method() === 'POST',
  );
  await studio.getByRole('button', { name: 'Generate entries' }).click();
  await sent;
  await page.evaluate(() => {
    const channel = new BroadcastChannel('sb-cloud-test-auth-token');
    channel.postMessage({ event: 'SIGNED_OUT', session: null });
    setTimeout(() => channel.close(), 100);
  });
  await expect(studio).toHaveCount(0);
  await response;
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), workspaceKey);
  expect(stored.entries.some((entry: { title: string }) => entry.title === 'Old account suggestion')).toBe(
    false,
  );
  await page.getByRole('button', { name: 'Create & complete entries' }).click();
  const nextStudio = page.getByRole('dialog', { name: 'Create & complete entries' });
  await expect(nextStudio.getByLabel('Creative brief')).toHaveValue('');
  await expect(nextStudio.getByRole('checkbox', { name: /I agree to send/ })).toBeDisabled();
});

test('AI entry studio stays accessible at a narrow width', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await mockService(page);
  await page.goto('/#assistant');
  await signInFromLanding(page);
  const studio = await openAiEntryStudio(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await studio.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await wcag(page);
});

test('AI entry studio reviews additions accessibly in the narrow light palette', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(({ key, appearance }) => localStorage.setItem(key, JSON.stringify(appearance)), {
    key: APPEARANCE_STORAGE_KEY,
    appearance: { ...DEFAULT_APPEARANCE, colors: APPEARANCE_PRESETS[4].colors },
  });
  await mockService(page, false, {
    assistantAnswer: aiEntries([{ fields: [{ label: 'Secret', value: 'A hidden star' }] }]),
  });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  const studio = await openAiEntryStudio(page);
  await studio.getByRole('radio', { name: 'Complete saved entries' }).check();
  await studio.getByRole('checkbox', { name: /Elowen Veyr/ }).check();
  await studio.getByRole('checkbox', { name: /I agree to send/ }).check();
  await studio.getByRole('button', { name: 'Generate completions' }).click();
  const results = studio.getByRole('region', { name: 'AI entry suggestions' });
  await expect(results.getByRole('checkbox', { name: 'Detail: Secret' })).toBeChecked();
  await expect(studio.getByRole('radio', { name: 'Create new entries' })).toBeDisabled();
  await expect(studio.getByRole('checkbox', { name: /Elowen Veyr/ })).toBeDisabled();
  await expect(studio.getByLabel('Creative guidance')).toBeDisabled();
  const list = studio.getByRole('group', { name: 'Entries to complete' });
  await list.focus();
  await expect(list).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await studio.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await wcag(page);
});

test('AI entry studio selects all but previews and processes only the allowed batch', async ({ page }) => {
  const requests = await mockService(page, false, {
    accountLimit: 2,
    assistantAnswer: aiEntries([{ fields: [{ label: 'Possibility', value: 'A new thread' }] }]),
  });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  const studio = await openAiEntryStudio(page);
  await studio.getByRole('radio', { name: 'Complete saved entries' }).check();
  await studio.getByRole('button', { name: 'Select all active (10)' }).click();
  await expect(studio.getByText('10 selected', { exact: true })).toBeVisible();
  await expect(studio.getByText(/8 selected entries remain for a later run/)).toBeVisible();
  const preview = studio.getByRole('region', { name: 'Exact AI requests to be sent' });
  await expect(preview.locator('details')).toHaveCount(3); // Two requests plus the fixed instruction.
  await studio.getByRole('radio', { name: /Automatically save/ }).check();
  await studio.getByRole('checkbox', { name: /I agree to send the displayed 2 requests/ }).check();
  await studio.getByRole('button', { name: 'Generate completions' }).click();
  await expect(studio.getByRole('status').filter({ hasText: '2 changes added to 2 entries' })).toBeVisible();
  await expect(studio.getByText('8 selected', { exact: true })).toBeVisible();
  expect(requests.filter((item) => item.path === '/api/assistant')).toHaveLength(2);
});

test('AI entry studio refuses to apply over an unreadable or unsaved editor draft', async ({ page }) => {
  await mockService(page, false, {
    assistantAnswer: aiEntries([{ fields: [{ label: 'New idea', value: 'A hidden trail' }] }]),
  });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  await page.waitForFunction((key) => localStorage.getItem(key) !== null, workspaceKey);
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    const draftKey = `mythos-codex.editor-draft.v1.${JSON.stringify([archive._localDraftScope, 'el-01'])}`;
    localStorage.setItem(draftKey, 'unreadable newer draft');
  }, workspaceKey);
  const before = await page.evaluate((key) => localStorage.getItem(key), workspaceKey);
  const studio = await openAiEntryStudio(page);
  await studio.getByRole('radio', { name: 'Complete saved entries' }).check();
  await studio.getByRole('checkbox', { name: /Elowen Veyr/ }).check();
  await studio.getByRole('radio', { name: /Automatically save/ }).check();
  await studio.getByRole('checkbox', { name: /I agree to send/ }).check();
  await studio.getByRole('button', { name: 'Generate completions' }).click();
  await expect(studio.getByRole('alert')).toContainText('unsaved browser draft');
  await expect(studio.getByRole('region', { name: 'AI entry suggestions' })).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), workspaceKey)).toBe(before);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).some((key) => localStorage.getItem(key) === 'unreadable newer draft'),
    ),
  ).toBe(true);
});

test('AI entry studio fails closed when draft storage cannot be read', async ({ page }) => {
  await mockService(page, false, {
    assistantDelayMs: 900,
    assistantAnswer: aiEntries([{ fields: [{ label: 'New idea', value: 'A hidden trail' }] }]),
  });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  const studio = await openAiEntryStudio(page);
  await studio.getByRole('radio', { name: 'Complete saved entries' }).check();
  await studio.getByRole('checkbox', { name: /Elowen Veyr/ }).check();
  await studio.getByRole('radio', { name: /Automatically save/ }).check();
  await studio.getByRole('checkbox', { name: /I agree to send/ }).check();
  const before = await page.evaluate((key) => localStorage.getItem(key), workspaceKey);
  const sent = page.waitForRequest(
    (request) => request.url().endsWith('/api/assistant') && request.method() === 'POST',
  );
  await studio.getByRole('button', { name: 'Generate completions' }).click();
  await sent;
  await page.evaluate(() => {
    const original = Storage.prototype.getItem;
    (window as typeof window & { originalGetItem?: typeof Storage.prototype.getItem }).originalGetItem =
      original;
    Storage.prototype.getItem = function (name) {
      if (name.startsWith('mythos-codex.editor-draft.v1.'))
        throw new DOMException('Blocked', 'SecurityError');
      return original.call(this, name);
    };
  });
  await expect(studio.getByRole('alert')).toContainText('Could not save to browser storage');
  expect(await page.evaluate((key) => localStorage.getItem(key), workspaceKey)).toBe(before);
  const results = studio.getByRole('region', { name: 'AI entry suggestions' });
  await expect(results.getByRole('checkbox', { name: 'Detail: New idea' })).toBeChecked();
  await page.evaluate(() => {
    Storage.prototype.getItem = (
      window as typeof window & { originalGetItem: typeof Storage.prototype.getItem }
    ).originalGetItem;
  });
  await results.getByRole('button', { name: 'Apply selected suggestions' }).click();
  await expect(studio.getByRole('status').filter({ hasText: '1 change added to 1 entry' })).toBeVisible();
});

test('AI entry studio keeps proposals when browser storage fails, then permits reviewed retry', async ({
  page,
}) => {
  await mockService(page, false, {
    assistantDelayMs: 900,
    assistantAnswer: aiEntries([{ title: 'The Glass Garden', type: 'World', summary: 'A world of glass.' }]),
  });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  const studio = await openAiEntryStudio(page);
  await studio.getByLabel('Creative brief').fill('A glass garden.');
  await studio.getByRole('radio', { name: /Automatically save/ }).check();
  await studio.getByRole('checkbox', { name: /I agree to send/ }).check();
  const before = await page.evaluate((key) => localStorage.getItem(key), workspaceKey);
  const sent = page.waitForRequest(
    (request) => request.url().endsWith('/api/assistant') && request.method() === 'POST',
  );
  await studio.getByRole('button', { name: 'Generate entries' }).click();
  await sent;
  await page.evaluate((key) => {
    const original = Storage.prototype.setItem;
    (window as typeof window & { originalSetItem?: typeof Storage.prototype.setItem }).originalSetItem =
      original;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException('Full', 'QuotaExceededError');
      return original.call(this, name, value);
    };
  }, workspaceKey);
  await expect(studio.getByRole('alert')).toContainText('Could not save to browser storage');
  expect(await page.evaluate((key) => localStorage.getItem(key), workspaceKey)).toBe(before);
  const results = studio.getByRole('region', { name: 'AI entry suggestions' });
  await expect(results.getByRole('checkbox', { name: /Add The Glass Garden/ })).toBeChecked();
  await page.evaluate(() => {
    Storage.prototype.setItem = (
      window as typeof window & { originalSetItem: typeof Storage.prototype.setItem }
    ).originalSetItem;
  });
  await results.getByRole('button', { name: 'Apply selected suggestions' }).click();
  await expect(studio.getByRole('status').filter({ hasText: '1 new entry added as Draft' })).toBeVisible();
  const after = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), workspaceKey);
  expect(after.entries.some((entry: { title: string }) => entry.title === 'The Glass Garden')).toBe(true);
});

test('AI entry studio detects another stored archive before applying an automatic result', async ({
  page,
}) => {
  await mockService(page, false, {
    assistantDelayMs: 900,
    assistantAnswer: aiEntries([{ title: 'Must not overwrite', type: 'Lore' }]),
  });
  await page.goto('/#assistant');
  await signInFromLanding(page);
  const studio = await openAiEntryStudio(page);
  await studio.getByLabel('Creative brief').fill('A legend.');
  await studio.getByRole('radio', { name: /Automatically save/ }).check();
  await studio.getByRole('checkbox', { name: /I agree to send/ }).check();
  const sent = page.waitForRequest(
    (request) => request.url().endsWith('/api/assistant') && request.method() === 'POST',
  );
  await studio.getByRole('button', { name: 'Generate entries' }).click();
  await sent;
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    archive.universe.name = 'A newer archive';
    localStorage.setItem(key, JSON.stringify(archive));
  }, workspaceKey);
  await expect(studio.getByRole('alert')).toContainText('changed in another tab');
  const after = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), workspaceKey);
  expect(after.universe.name).toBe('A newer archive');
  expect(after.entries.some((entry: { title: string }) => entry.title === 'Must not overwrite')).toBe(false);
  await expect(studio.getByRole('region', { name: 'AI entry suggestions' })).toBeVisible();
});
