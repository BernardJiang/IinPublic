/**
 * @jest-environment jsdom
 */
import { showBlockConfirmModal } from '../../web/ui/block-notify-modal';
import { uiText, type UiTranslationKey } from '../../web/ui/ui-translations';
import type { KnownPerson } from '../../shared/types';

const friend = { userId: 'friend-1', labels: ['friend'], addedAt: new Date() } as unknown as KnownPerson;
const open = (people: KnownPerson[]) => showBlockConfirmModal({
  getKnownPeople: () => people,
  isBlockedByMe: () => false,
  escapeHtml: (value) => value,
  text: (key: UiTranslationKey) => uiText('en', key),
});
const press = (testid: string) => document.querySelector<HTMLElement>(`[data-testid="${testid}"]`)!.click();

describe('block confirmation', () => {
  it('asks before blocking even when there are no contacts to tell', async () => {
    const decision = open([]);
    expect(document.querySelector('[data-testid="block-notify-confirm"]')).toBeNull();
    press('block-notify-skip');
    await expect(decision).resolves.toEqual({});
    expect(document.getElementById('block-notify-modal')).toBeNull();
  });

  it('blocks no one on Cancel or a tap outside', async () => {
    const cancelled = open([friend]);
    press('block-cancel');
    await expect(cancelled).resolves.toBeNull();
    const dismissed = open([friend]);
    document.getElementById('block-notify-modal')!.click();
    await expect(dismissed).resolves.toBeNull();
  });

  it('returns whom to tell when asked to', async () => {
    const decision = open([friend]);
    press('block-notify-confirm');
    expect((await decision)?.notify?.recipientUserIds).toEqual(['friend-1']);
  });
});
