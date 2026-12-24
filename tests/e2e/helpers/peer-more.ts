import { expect, type Page } from '@playwright/test';

/** Opens "Profile and history" on a person's page (closed until tapped, UI-9). */
export async function openPeerMore(page: Page): Promise<void> {
  const more = page.locator('#peer-more');
  await expect(page.locator('#peer-detail-overlay')).toBeVisible({ timeout: 15_000 });
  if ((await more.getAttribute('open')) === null) await more.locator('> summary').click();
}
