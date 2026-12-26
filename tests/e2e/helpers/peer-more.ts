import { expect, type Page } from '@playwright/test';

/** Opens "Profile and history" on a person's page (closed until tapped, UI-9). */
export async function openPeerMore(page: Page): Promise<void> {
  const more = page.locator('#peer-more');
  await expect(page.locator('#peer-detail-overlay')).toBeVisible({ timeout: 15_000 });
  if ((await more.getAttribute('open')) === null) await more.locator('> summary').click();
}

/** Block or Unblock from the ⋯ of the person page, the only place it is. The page closes after it. */
export async function toggleBlockOnPersonPage(page: Page, to: 'block' | 'unblock'): Promise<void> {
  await expect(page.locator('#peer-detail-overlay')).toBeVisible({ timeout: 15_000 });
  const button = page.locator('#peer-block-user-btn');
  await page.locator('#peer-overflow-btn').click();
  await expect(button).toContainText(to === 'block' ? 'Block User' : 'Unblock User');
  await button.click();
  if (to === 'block') await page.locator('[data-testid="block-notify-skip"]').click();
  await expect(page.locator('#peer-detail-overlay')).toBeHidden({ timeout: 10_000 });
}
