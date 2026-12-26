import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { EditorDraft } from '../../src/lib/drafts';
import { openLocalArchive } from './helpers';

const endpoint = 'https://cloud-test.example.invalid';
const user = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'archivist@example.invalid',
  aud: 'authenticated',
  role: 'authenticated',
  app_metadata: {},
  user_metadata: {},
  created_at: '2026-01-01T00:00:00.000Z',
};
const draftPrefix = 'mythos-codex.editor-draft.v1.';
const archiveKey = 'mythos-codex.workspace.v1';

type Copy = { id: string; title: string; created_at: string; source_saved_at: string; document: EditorDraft };
function mockService() {
  const copies: Copy[] = [];
  let uploads = 0;
  let reads = 0;
  let readGate: Promise<void> | null = null;
  let readWaiting = false;
  async function attach(context: BrowserContext) {
    await context.route(`${endpoint}/**`, async (route) => {
      const path = new URL(route.request().url()).pathname;
      const method = route.request().method();
      const json = (body: unknown, status = 200) =>
        route.fulfill({
          status,
          contentType: 'application/json',
          body: JSON.stringify(body),
          headers: { 'access-control-allow-origin': '*' },
        });
      if (method === 'OPTIONS')
        return route.fulfill({
          status: 204,
          headers: {
            'access-control-allow-origin': '*',
            'access-control-allow-headers': '*',
            'access-control-allow-methods': '*',
          },
        });
      if (path === '/auth/v1/token')
        return json({
          access_token: 'mock.header.signature',
          refresh_token: 'mock-refresh',
          token_type: 'bearer',
          expires_in: 3600,
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          user,
        });
      if (path === '/auth/v1/user') return json(user);
      if (path === '/rest/v1/mythos_universes') return json([]);
      if (path.startsWith('/rest/v1/rpc/mythos_') && path.includes('cloud_draft')) {
        const body = route.request().postDataJSON() as {
          p_expected_user: string;
          p_id?: string;
          p_document?: EditorDraft;
        };
        if (body.p_expected_user !== user.id) return json({ code: '42501', message: 'Account changed' }, 403);
        if (path.endsWith('save_cloud_draft')) {
          uploads += 1;
          if (!body.p_document) return json({ message: 'Missing document' }, 400);
          const copy = {
            id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(uploads).padStart(12, '0')}`,
            title: body.p_document.form.title,
            created_at: new Date().toISOString(),
            source_saved_at: body.p_document.savedAt,
            document: structuredClone(body.p_document),
          };
          copies.unshift(copy);
          const { document: _document, ...meta } = copy;
          return json(meta);
        }
        if (path.endsWith('list_cloud_drafts'))
          return json(copies.map(({ document: _document, ...meta }) => meta));
        if (path.endsWith('read_cloud_draft')) {
          reads += 1;
          if (readGate) {
            const gate = readGate;
            readGate = null;
            readWaiting = true;
            await gate;
            readWaiting = false;
          }
          return json(copies.find((copy) => copy.id === body.p_id)?.document ?? null);
        }
        if (path.endsWith('delete_cloud_draft')) {
          const index = copies.findIndex((copy) => copy.id === body.p_id);
          if (index === -1) return json({ message: 'Draft not found' }, 403);
          copies.splice(index, 1);
          return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
        }
      }
      return json({ message: `Unexpected mock request: ${method} ${path}` }, 404);
    });
  }
  return {
    attach,
    copies,
    get uploads() {
      return uploads;
    },
    get reads() {
      return reads;
    },
    get readWaiting() {
      return readWaiting;
    },
    holdNextRead() {
      let release!: () => void;
      readGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => release();
    },
  };
}

async function signIn(page: Page) {
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(`Signed in as ${user.email}`)).toBeVisible();
}

async function createInterruptedDraft(page: Page) {
  await openLocalArchive(page);
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('A cross-device idea');
  await editor.getByLabel(/Story & notes/).fill('Unfinished notes remain private.');
  await expect(editor.getByText('Draft saved on this device.', { exact: false })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
}

test('copies a local draft only on request and recovers it on another device without overwriting an entry', async ({
  page,
  context,
  browser,
}) => {
  const service = mockService();
  await service.attach(context);
  page.on('dialog', (dialog) => dialog.accept());
  await createInterruptedDraft(page);
  await signIn(page);
  const local = page.getByRole('region', { name: 'Local draft recovery' });
  await expect(local.getByText('A cross-device idea')).toBeVisible();
  expect(service.uploads).toBe(0);
  const initialRaw = await page.evaluate((p) => {
    const key = Object.keys(localStorage).find((item) => item.startsWith(p));
    return key ? localStorage.getItem(key) : null;
  }, draftPrefix);
  await local.getByRole('button', { name: 'Copy to private cloud' }).click();
  await expect(local.getByText('A separate cloud recovery copy was saved.', { exact: false })).toBeVisible();
  expect(service.uploads).toBe(1);
  expect(service.copies[0].document.form.body).toBe('Unfinished notes remain private.');
  expect(
    await page.evaluate((p) => {
      const key = Object.keys(localStorage).find((item) => item.startsWith(p));
      return key ? localStorage.getItem(key) : null;
    }, draftPrefix),
  ).toBe(initialRaw);

  const otherContext = await browser.newContext({ baseURL: 'http://127.0.0.1:4173' });
  try {
    await service.attach(otherContext);
    const other = await otherContext.newPage();
    other.on('dialog', (dialog) => dialog.accept());
    await openLocalArchive(other, '/#settings');
    await signIn(other);
    const before = await other.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey);
    const recovery = other.getByRole('region', { name: 'Local draft recovery' });
    await recovery.getByRole('button', { name: 'Load cloud recovery copies' }).click();
    await expect(recovery.getByText('A cross-device idea')).toBeVisible();
    const accessibility = await new AxeBuilder({ page: other })
      .include('.cloud-draft-recovery')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
    ).toEqual([]);

    // A late network response after leaving Settings must not open an editor in another context.
    const release = service.holdNextRead();
    await recovery.getByRole('button', { name: 'Restore as new' }).click();
    await expect.poll(() => service.readWaiting).toBe(true);
    await other.getByRole('button', { name: 'Overview', exact: true }).click();
    release();
    await expect.poll(() => service.readWaiting).toBe(false);
    await expect(other.getByRole('dialog')).toHaveCount(0);
    await other.getByRole('button', { name: 'Settings', exact: true }).click();
    await recovery.getByRole('button', { name: 'Load cloud recovery copies' }).click();
    await recovery.getByRole('button', { name: 'Restore as new' }).click();
    const editor = other.getByRole('dialog');
    await expect(editor.getByLabel(/Entry name/)).toHaveValue('A cross-device idea');
    await expect(editor.getByLabel(/Story & notes/)).toHaveValue('Unfinished notes remain private.');
    await editor.getByRole('button', { name: 'Create entry' }).click();
    await expect(
      other.getByRole('dialog').getByRole('heading', { name: 'A cross-device idea' }),
    ).toBeVisible();
    const after = await other.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey);
    expect(after.entries.length).toBe(before.entries.length + 1);
    expect(after.entries.slice(1)).toEqual(before.entries);
    expect(service.copies).toHaveLength(1);
    await other.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
    await recovery.getByRole('button', { name: 'Delete cloud copy' }).click();
    await expect(recovery.getByText('The cloud recovery copy was deleted.')).toBeVisible();
    expect(service.copies).toHaveLength(0);
    expect(
      await page.evaluate(
        (p) => Object.keys(localStorage).filter((key) => key.startsWith(p)).length,
        draftPrefix,
      ),
    ).toBe(1);
  } finally {
    await otherContext.close();
  }
});

test('does not upload a local draft that changed since the list was rendered', async ({ page, context }) => {
  const service = mockService();
  await service.attach(context);
  page.on('dialog', (dialog) => dialog.accept());
  await createInterruptedDraft(page);
  await signIn(page);
  await page.evaluate((p) => {
    const key = Object.keys(localStorage).find((item) => item.startsWith(p));
    if (!key) throw new Error('No local draft');
    const value = JSON.parse(localStorage.getItem(key)!);
    value.form.body = 'Newer version in another tab';
    localStorage.setItem(key, JSON.stringify(value));
  }, draftPrefix);
  const recovery = page.getByRole('region', { name: 'Local draft recovery' });
  await recovery.getByRole('button', { name: 'Copy to private cloud' }).click();
  await expect(recovery.getByRole('alert')).toContainText('changed in another tab');
  expect(service.uploads).toBe(0);
  expect(service.copies).toHaveLength(0);
});
