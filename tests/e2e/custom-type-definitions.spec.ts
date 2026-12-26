import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openLocalArchive } from './helpers';

const archiveKey = 'mythos-codex.workspace.v1';

test('creates a reusable template, applies it without replacing values, and restores it from backup', async ({
  page,
}) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page, '/#settings');
  let settings = page.getByRole('region', { name: 'Custom type templates' });
  await settings.getByRole('button', { name: 'New custom type template' }).click();
  let dialog = page.getByRole('dialog', { name: 'New custom type template' });
  await dialog.getByLabel('Template name').fill('Vehicle');
  await dialog.getByLabel('Template icon').selectOption('compass');
  await dialog.getByLabel(/Suggested detail names/).fill('Crew\ncrew');
  await dialog.getByRole('button', { name: 'Save template' }).click();
  await expect(dialog.getByRole('alert')).toContainText('repeated field names');
  await dialog.getByLabel(/Suggested detail names/).fill('Crew\nRange');
  await dialog.getByRole('button', { name: 'Save template' }).click();
  await expect(settings.getByRole('button', { name: 'Edit Vehicle template' })).toBeVisible();
  await expect
    .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey))
    .toMatchObject({
      schemaVersion: 5,
      visualViews: [],
      customTypeDefinitions: [{ name: 'Vehicle', icon: 'compass', fields: ['Crew', 'Range'] }],
    });

  // A visual view saved after the template must not downgrade or erase v5.
  await page.getByRole('button', { name: /^Timeline/ }).click();
  const views = page.getByRole('region', { name: 'Saved timeline views' });
  await views.getByRole('button', { name: 'Save current timeline view' }).click();
  await views.getByLabel('Name for saved timeline view').fill('Vehicle era');
  await views.getByRole('button', { name: 'Save view', exact: true }).click();
  await expect
    .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), archiveKey))
    .toMatchObject({
      schemaVersion: 5,
      visualViews: [{ name: 'Vehicle era' }],
      customTypeDefinitions: [{ name: 'Vehicle' }],
    });

  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Entry name/).fill('The silver vessel');
  await dialog.getByLabel('Entry type').selectOption('Custom');
  await dialog.getByText('Structured details').click();
  await dialog.getByRole('button', { name: 'Add detail', exact: true }).click();
  await dialog.getByLabel('Detail 1 name').fill('Crew');
  await dialog.getByLabel('Detail 1 value').fill('Nine trusted navigators');
  await dialog.getByLabel('Custom type template').selectOption({ label: 'Vehicle' });
  await dialog.getByRole('button', { name: 'Apply template' }).click();
  await expect(
    dialog.getByRole('status').filter({ hasText: 'Applied Vehicle and added 1 detail' }),
  ).toBeVisible();
  await expect(dialog.getByLabel(/Custom type name/)).toHaveValue('Vehicle');
  await expect(dialog.getByLabel('Detail 1 value')).toHaveValue('Nine trusted navigators');
  await expect(dialog.getByLabel('Detail 2 name')).toHaveValue('Range');
  await expect(dialog.getByLabel('Detail 2 value')).toHaveValue('');
  await dialog.getByRole('button', { name: 'Apply template' }).click();
  await expect(dialog.locator('.structured-field-row')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Create entry' }).click();
  await expect(page.getByRole('dialog').getByText('Nine trusted navigators')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await expect
    .poll(() =>
      page.evaluate(
        (key) =>
          JSON.parse(localStorage.getItem(key)!).entries.some(
            (entry: { title: string }) => entry.title === 'The silver vessel',
          ),
        archiveKey,
      ),
    )
    .toBe(true);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON backup' }).click();
  const backup = await download;
  const data = JSON.parse(await readFile((await backup.path())!, 'utf8'));
  expect(data).toMatchObject({
    schemaVersion: 5,
    customTypeDefinitions: [{ name: 'Vehicle' }],
    visualViews: [{ name: 'Vehicle era' }],
  });
  expect(data.entries.find((entry: { title: string }) => entry.title === 'The silver vessel')).toMatchObject({
    customType: 'Vehicle',
    fields: [
      { label: 'Crew', value: 'Nine trusted navigators' },
      { label: 'Range', value: '' },
    ],
  });

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  settings = page.getByRole('region', { name: 'Custom type templates' });
  await settings.getByRole('button', { name: 'Edit Vehicle template' }).click();
  dialog = page.getByRole('dialog', { name: 'Edit custom type template' });
  await dialog.getByLabel('Template name').fill('Vehicles');
  await dialog.getByLabel(/Suggested detail names/).fill('Crew\nCargo');
  await dialog.getByRole('button', { name: 'Save template' }).click();
  await settings.getByRole('button', { name: 'Delete Vehicles template' }).click();
  await expect
    .poll(() =>
      page.evaluate((key) => {
        const archive = JSON.parse(localStorage.getItem(key)!);
        return {
          version: archive.schemaVersion,
          definitions: archive.customTypeDefinitions,
          views: archive.visualViews,
          entry: archive.entries.find((item: { title: string }) => item.title === 'The silver vessel'),
        };
      }, archiveKey),
    )
    .toMatchObject({
      version: 5,
      definitions: [],
      views: [{ name: 'Vehicle era' }],
      entry: {
        customType: 'Vehicle',
        fields: [
          { label: 'Crew', value: 'Nine trusted navigators' },
          { label: 'Range', value: '' },
        ],
      },
    });

  await page.getByLabel('Choose a JSON backup').setInputFiles((await backup.path())!);
  await page.getByRole('dialog').getByRole('button', { name: 'Replace and restore' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(
    page
      .getByRole('region', { name: 'Custom type templates' })
      .getByRole('button', { name: 'Edit Vehicle template' }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).visualViews[0].name, archiveKey),
    )
    .toBe('Vehicle era');
});

test('refuses to partially apply a template when there are too few detail slots', async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openLocalArchive(page);
  await page.evaluate((key) => {
    const archive = JSON.parse(localStorage.getItem(key)!);
    archive.schemaVersion = 5;
    archive.visualViews = [];
    archive.customTypeDefinitions = [
      { id: 'vehicle', name: 'Vehicle', icon: 'star', fields: ['Crew', 'Range'] },
    ];
    const entry = archive.entries.find((item: { id: string }) => item.id === 'el-01');
    entry.type = 'Custom';
    entry.customType = 'Character profile';
    entry.fields = Array.from({ length: 29 }, (_, index) => ({
      label: `Existing ${index}`,
      value: `Keep ${index}`,
    }));
    localStorage.setItem(key, JSON.stringify(archive));
  }, archiveKey);
  await page.reload();
  await page
    .getByRole('region', { name: 'Favorite entries' })
    .getByRole('button', { name: /Elowen Veyr/ })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Edit entry' }).click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('Custom type template').selectOption({ label: 'Vehicle' });
  await editor.getByRole('button', { name: 'Apply template' }).click();
  await expect(editor.getByRole('status').filter({ hasText: 'only 1 remain' })).toBeVisible();
  await expect(editor.getByLabel(/Custom type name/)).toHaveValue('Character profile');
  await editor.getByText('Structured details').click();
  await expect(editor.locator('.structured-field-row')).toHaveCount(29);
  await expect(editor.getByLabel('Detail 1 value')).toHaveValue('Keep 0');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect
    .poll(() =>
      page.evaluate((key) => {
        const entry = JSON.parse(localStorage.getItem(key)!).entries.find(
          (item: { id: string }) => item.id === 'el-01',
        );
        return [entry.customType, entry.fields.length, entry.fields[0].value];
      }, archiveKey),
    )
    .toEqual(['Character profile', 29, 'Keep 0']);
});

test('protects unsaved template changes and is accessible at a narrow width', async ({ page }) => {
  let discards = 0;
  page.on('dialog', (dialog) => {
    if (dialog.message().includes('Discard the unsaved template changes')) {
      discards += 1;
      return discards === 1 ? dialog.dismiss() : dialog.accept();
    }
    return dialog.accept();
  });
  await openLocalArchive(page, '/#settings');
  await page.setViewportSize({ width: 320, height: 800 });
  const settings = page.getByRole('region', { name: 'Custom type templates' });
  const opener = settings.getByRole('button', { name: 'New custom type template' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'New custom type template' });
  await dialog.getByLabel('Template name').fill('Unsaved vehicle');
  const accessibility = await new AxeBuilder({ page })
    .include('.modal')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await dialog.getByRole('button', { name: 'Cancel template' }).click();
  await expect(dialog.getByLabel('Template name')).toHaveValue('Unsaved vehicle');
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect(discards).toBe(2);
});
