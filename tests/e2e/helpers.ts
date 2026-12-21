import type { Page } from '@playwright/test';

// Exercise the explicit local-only route instead of silently bypassing the
// welcome screen. It survives reloads in this tab, not in a new browser tab.
export async function openLocalArchive(page: Page, url = '/') {
  await page.goto(url);
  const alreadyChosen = await page.evaluate(
    () => sessionStorage.getItem('mythos-codex.local-entry.v1') === 'yes',
  );
  if (!alreadyChosen) await page.getByRole('button', { name: 'Continue with a local archive' }).click();
  await page.locator('.app-shell').waitFor({ state: 'visible' });
  await page.waitForFunction(() => localStorage.getItem('mythos-codex.workspace.v1') !== null);
}
