import { expect, test } from '@playwright/test';
import { openLocalArchive } from './helpers';
import type { EditorDraft } from '../../src/lib/drafts';

test('makes an explicit point-in-time cloud copy directly from the editor', async ({ page }) => {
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
  let uploaded: EditorDraft | null = null;
  let count = 0;
  await page.route(`${endpoint}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
        headers: { 'access-control-allow-origin': '*' },
      });
    if (route.request().method() === 'OPTIONS')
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
    if (path === '/rest/v1/rpc/mythos_save_cloud_draft') {
      const body = route.request().postDataJSON() as { p_expected_user: string; p_document: EditorDraft };
      expect(body.p_expected_user).toBe(user.id);
      uploaded = body.p_document;
      count += 1;
      return json({
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        title: body.p_document.form.title,
        created_at: new Date().toISOString(),
        source_saved_at: body.p_document.savedAt,
      });
    }
    return json({ message: `Unexpected mock request: ${path}` }, 404);
  });
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('a sufficiently long password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(`Signed in as ${user.email}`)).toBeVisible();
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel(/Entry name/).fill('Not yet saved');
  await editor.getByLabel(/Story & notes/).fill('The first version of the idea.');
  expect(count).toBe(0);
  await editor.getByRole('button', { name: 'Copy editor draft to cloud' }).click();
  await expect(editor.getByText('Cloud recovery copy saved.', { exact: false })).toBeVisible();
  expect(count).toBe(1);
  expect(uploaded).toMatchObject({
    form: { title: 'Not yet saved', body: 'The first version of the idea.' },
  });
  await editor.getByLabel(/Story & notes/).fill('Later changes are not automatically copied.');
  expect(count).toBe(1);
  expect(uploaded).toMatchObject({ form: { body: 'The first version of the idea.' } });
});
