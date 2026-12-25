import { expect, type Locator, type Page } from '@playwright/test';
import { ensurePointOnRow } from './talks-matching-flow';

/**
 * Talks rows have no buttons (owner design 2026-10-24): a tap acts on a tag, a long-press selects a
 * row for the AppBar's ✕ Pass · ♡ Like · 📌 Pin. These helpers drive that like a person would.
 */
/** A long press opens a row's details: a tag's popularity, my answer and every place (UI-10). */
export async function openRowDetails(page: Page, row: Locator): Promise<Locator> {
  await longPressTalkRow(page, row);
  const popup = page.locator('#item-details-popup');
  await expect(popup).toBeVisible();
  return popup;
}

export async function longPressTalkRow(page: Page, row: Locator): Promise<void> {
  // A list redrawn just then (late data) replaces the row: look again.
  await expect(() => row.scrollIntoViewIfNeeded({ timeout: 2_000 })).toPass({ timeout: 10_000 });
  const box = await row.boundingBox();
  if (!box) throw new Error('row is not visible for a long-press');
  // Away from the left edge: a card keeps its type badge (which takes no gestures) there.
  const release = await ensurePointOnRow(page, row, box.x + box.width * 0.6, box.y + box.height / 2);
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
  await release();
  await expect(row).toHaveClass(/is-selected/);
}

export async function talkToolbarAction(page: Page, row: Locator, action: 'pass' | 'like' | 'pin' | 'group'): Promise<void> {
  await longPressTalkRow(page, row);
  // On a Talk card the long-press also opens its details popup; closing it keeps the selection.
  const closeDetails = page.locator('#close-item-details-popup');
  if (await closeDetails.isVisible().catch(() => false)) await closeDetails.click();
  const button = page.locator(`#talks-tap-${action}-btn`);
  await expect(button).toBeEnabled();
  // Group is only in the ⋯ menu.
  if (action === 'group') await page.locator('#app-bar-overflow-btn').click();
  await button.click();
}

/** Holds a finger on a row until it is selected, then carries it onto `target` and lets go. */
export async function touchCarryTalkRow(page: Page, row: Locator, target: Locator): Promise<void> {
  const [from, to] = [await row.boundingBox(), await target.boundingBox()];
  if (!from || !to) throw new Error('row or target is not on the screen');
  const start = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const end = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  const release = await ensurePointOnRow(page, row, start.x, start.y);
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
    await page.waitForTimeout(650);
    for (let i = 1; i <= 12; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: start.x + ((end.x - start.x) * i) / 12, y: start.y + ((end.y - start.y) * i) / 12 }] });
      await page.waitForTimeout(16);
    }
    await expect(page.locator('.talk-group-ghost')).toBeVisible();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await release();
    await cdp.detach().catch(() => undefined);
  }
  await expect(page.locator('.talk-group-ghost')).toHaveCount(0);
}
