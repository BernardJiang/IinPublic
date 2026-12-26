/** Settings → Credit: what other people said about me, as the hub counts it, and my own matches. */
import { CONFIG } from '../../shared/config';
import { roomCreationCredit } from '../../shared/room-creation-credit';
import type { Reputation, User } from '../../shared/types';
import { readCredit } from '../services/credit-reader';
import { readExchanges } from '../services/exchange-view';
import { graphOpenAttrs, type GraphOpen } from './graph-open';
import { escapeHtml } from './ui-formatters';
import type { UiTranslationKey } from './ui-translations';

export type CreditTexts = {
  t: (key: UiTranslationKey) => string;
  tf: (key: UiTranslationKey, values: Record<string, string | number>) => string;
};

/** "4.5", or a dash while nobody has rated: 3.0 would look like somebody's opinion. */
export function starsText(reputation: Partial<Reputation> | undefined): string {
  return reputation?.reviewCount ? Number(reputation.starRating || 0).toFixed(1) : '–';
}

/** One number; a link when what it counts is on this device. */
function tile(id: string, label: string, value: string | number, leadsTo?: GraphOpen): string {
  return `<div class="credit-tile" data-testid="credit-${id}"${leadsTo ? ` ${graphOpenAttrs(leadsTo)}` : ''}><small>${escapeHtml(label)}</small><strong>${escapeHtml(String(value))}</strong></div>`;
}

export function creditHtml(reputation: Partial<Reputation>, { t, tf }: CreditTexts): string {
  // Nobody else counts my matches for me: they are on this device.
  const matched = [...new Set(readExchanges().filter((exchange) => exchange.outcome === 'match').map((exchange) => exchange.talkId))];
  const place = roomCreationCredit(reputation as Reputation, undefined, {
    minFriendMarks: CONFIG.PLACE_CREATE_MIN_FRIEND_MARKS,
    maxBlocksExclusive: CONFIG.PLACE_CREATE_MAX_BLOCKS_EXCLUSIVE,
  });
  return `
    ${tile('reviews', t('meReviews'), reputation.reviewCount ?? 0)}
    ${tile('stars', t('meStarRating'), starsText(reputation))}
    ${tile('friends', t('meFriends'), reputation.friendsCount ?? 0)}
    ${tile('blocks', t('meBlocks'), reputation.blockCount ?? 0)}
    ${tile('liked', t('meLiked'), reputation.likedCount ?? 0)}
    ${tile('disliked', t('meDisliked'), reputation.dislikedCount ?? 0)}
    ${tile('matches', t('meMatches'), matched.length, matched.length ? { to: 'talks', label: t('meMatches'), talkIds: matched } : undefined)}
    ${tile('adult', t('meAgeVerified'), reputation.ageVerified ? '18+' : t('unavailable'))}
    <div class="credit-place" data-testid="room-creation-credit">
      <small>${t('meRoomCreationCredit')}</small>
      <div>${place.eligible ? t('meRoomCreationUnlocked') : tf('meRoomCreationLocked', {
        requiredFriends: place.requiredFriendMarks,
        maximumBlocks: place.maximumAllowedBlocks,
        friends: place.friendMarks,
        blocks: place.blockCount,
      })}</div>
    </div>`;
}

/** The numbers change while the app runs, so opening the page asks the hub again. */
export async function refreshOwnCredit(user: User | undefined, apiBase: string, texts: CreditTexts): Promise<void> {
  const box = document.getElementById('settings-credit-numbers');
  if (!user || !box) return;
  box.innerHTML = creditHtml(user.reputation ?? {}, texts);
  const { credit } = await readCredit(apiBase, user.id, user.id);
  if (!credit) return;
  // Whether it is hidden is my own setting, on this device.
  user.reputation = { ...user.reputation, ...credit, isHidden: user.reputation?.isHidden === true };
  if (box.isConnected) box.innerHTML = creditHtml(user.reputation, texts);
}
