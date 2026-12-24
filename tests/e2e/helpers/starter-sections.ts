import type { Page } from '@playwright/test';

/** Opens every closed section of starter tags on Talks (only the first one is open by itself). */
export async function openStarterSections(page: Page): Promise<void> {
  const closed = page.locator('#talks-list .starter-tag-group-heading[aria-expanded="false"]');
  while (await closed.count()) await closed.first().click({ timeout: 5_000 });
}
