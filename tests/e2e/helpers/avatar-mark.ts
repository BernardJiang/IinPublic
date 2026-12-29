import { expect, type Locator } from '@playwright/test';

/**
 * A tiny mark on an avatar's corner, partly over it: not a separate icon beside it (owner, 2026-12-28).
 * Its middle lies on the avatar's rim, so about half of it covers the avatar.
 */
export async function expectMarkOnAvatar(row: Locator, mark: '✈' | '🤖'): Promise<void> {
  const markOnRow = row.locator('.avatar-badge').filter({ hasText: mark });
  const badge = (await markOnRow.boundingBox())!;
  const avatar = (await markOnRow.locator('xpath=../*[1]').boundingBox())!; // the picture its wrap holds
  const right = badge.x + badge.width / 2 - (avatar.x + avatar.width / 2);
  const up = avatar.y + avatar.height / 2 - (badge.y + badge.height / 2);
  expect(badge.width).toBeLessThanOrEqual(avatar.width / 2);
  expect(right).toBeGreaterThan(0);
  expect(mark === '✈' ? up : -up).toBeGreaterThan(0);
  expect(Math.abs(Math.hypot(right, up) - avatar.width / 2)).toBeLessThan(3);
}
