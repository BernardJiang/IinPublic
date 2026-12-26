import type { KnownPerson } from '../../shared/types';
import { listContactGroups, resolveContactGroupUserIds, type ContactGroupOption } from '../../shared/contact-groups';
import { escapeHtml } from './ui-formatters';
import { activateModalAccessibility } from './modal-accessibility';
import {
  getUnsentBroadcastTalkIds,
  getUnsentBroadcastTalkIdsForReceiver,
  getUnsentBroadcastTalkReceiverIds,
} from './broadcast-delivery-selection';

export type BroadcastMember = { userId: string; stageName: string };

export type BroadcastControllerDeps = {
  getCurrentChatroom: () => string;
  setCurrentChatroom: (chatroomId: string) => void;
  getCurrentUserId: () => string;
  getCurrentChatroomMembers: () => BroadcastMember[];
  getKnownPeople: () => KnownPerson[];
  getBlockedUserIds: () => string[];
  getBroadcastableTalkIds: () => string[];
  /** Public or private: a contact-group send is deliberate (OPEN-112). */
  getGroupSendableTalkIds: () => string[];
  getMyTalks: () => Record<string, any>;
  /** Their own name (goes into records), not my nickname. */
  getPeerStageName: (userId: string) => string;
  showNotification: (message: string, type: 'info' | 'warning') => void;
  showTalkEditorDialog: () => void;
  emit: (event: string, payload: unknown) => void;
  t: (key: any) => string;
  tf: (key: any, vars: Record<string, string | number>) => string;
};

export type BroadcastController = ReturnType<typeof createBroadcastController>;

/** Exported for reuse by contacts-view.ts's block-notify group picker — same group-id → label mapping. */
export function formatContactGroupLabel(group: ContactGroupOption, t: BroadcastControllerDeps['t']): string {
  const builtInKeys: Record<string, string> = {
    all: 'allRelations',
    friend: 'friends',
    relative: 'relatives',
    coworker: 'coworkers',
    acquaintance: 'acquaintances',
    partner: 'partners',
    custom: 'custom',
  };
  const key = builtInKeys[group.id];
  return key ? t(key) : group.displayLabel;
}

function readRosterMembers(): BroadcastMember[] {
  return Array.from(
    document.querySelectorAll('#chatroom-members-list .chatroom-member-item[data-user-id]'),
  ).map((element) => {
    const node = element as HTMLElement;
    return {
      userId: node.dataset.userId || '',
      stageName: (node.dataset.stageName || 'User').trim() || 'User',
    };
  });
}

export function createBroadcastController(deps: BroadcastControllerDeps) {
  const getUnsentTalkIds = (receiverIds: string[]): string[] =>
    getUnsentBroadcastTalkIds(receiverIds);

  const getPendingBroadcastTalkIds = (): string[] => {
    const receiverIds = [
      ...deps.getCurrentChatroomMembers().map((member) => member.userId),
      ...readRosterMembers().map((member) => member.userId),
    ]
      .map((id) => String(id || '').trim())
      .filter((id) => Boolean(id) && id !== deps.getCurrentUserId());
    return getUnsentTalkIds([...new Set(receiverIds)]);
  };

  const getUnsentTalkReceiverIds = (
    talkIds: string[],
    receiverIds: string[],
  ): Record<string, string[]> => getUnsentBroadcastTalkReceiverIds(talkIds, receiverIds);

  const broadcastPendingTalksToMembers = (members: BroadcastMember[]): void => {
    const chatroomId = deps.getCurrentChatroom();
    if (!chatroomId) return;
    for (const peer of members) {
      const talkIds = getUnsentBroadcastTalkIdsForReceiver(peer.userId);
      if (talkIds.length > 0) {
        deps.emit('broadcastTalk', { chatroomId, members: [peer], talkIds, automatic: true });
      }
    }
  };

  const broadcastPendingTalksOnRoomEntry = (): void => {
    if (!deps.getCurrentChatroom()) return;
    broadcastPendingTalksToMembers(deps.getCurrentChatroomMembers());
  };

  /**
   * One Talk with Broadcast off, to one group of my relations. Talks with Broadcast on reach
   * people by themselves, and nobody is picked by hand (owner, 2026-12-25).
   */
  const showBroadcastToGroupDialog = (): void => {
    const myTalks = deps.getMyTalks();
    const talkIds = (): string[] => deps.getGroupSendableTalkIds().filter((id) => deps.getMyTalks()[id]?.disabled);
    const offered = talkIds();
    if (offered.length === 0) {
      deps.showNotification(deps.t('broadcastGroupNoOffTalk'), 'info');
      return;
    }
    const title = (id: string): string => String(myTalks[id]?.title || id);

    document.getElementById('broadcast-group-modal')?.remove();
    const modal = document.createElement('div');
    modal.id = 'broadcast-group-modal';
    modal.dataset.testid = 'broadcast-group-modal';
    modal.className = 'modal-overlay';
    modal.style.zIndex = '2000';
    const groupOptions = listContactGroups(deps.getKnownPeople())
      .map((group) => `<option value="${escapeHtml(group.id)}">${escapeHtml(formatContactGroupLabel(group, deps.t))} (${group.memberCount})</option>`)
      .join('');
    const talkOptions = [...offered].sort((a, b) => title(a).localeCompare(title(b)))
      .map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(title(id))}</option>`)
      .join('');
    modal.innerHTML = `
      <div class="modal-content group-send" role="dialog" aria-modal="true" aria-labelledby="broadcast-group-title">
        <div class="modal-header"><h2 id="broadcast-group-title" class="modal-title">${deps.t('broadcastGroupTitle')}</h2></div>
        <label>
          <span>${deps.t('broadcastGroupPickTalk')}</span>
          <select id="broadcast-group-talk-select" class="form-input" data-testid="broadcast-group-talk-select">${talkOptions}</select>
        </label>
        <label>
          <span>${deps.t('broadcastGroupPickGroup')}</span>
          <select id="broadcast-group-select" class="form-input" data-testid="broadcast-group-select">${groupOptions}</select>
        </label>
        <div id="broadcast-group-preview" aria-live="polite" data-testid="broadcast-group-preview"></div>
        <div class="modal-actions">
          <button type="button" class="btn" data-testid="broadcast-group-cancel">${deps.t('cancel')}</button>
          <button type="button" class="btn primary-btn" data-testid="broadcast-group-confirm">${deps.t('conversationSend')}</button>
        </div>
      </div>`;
    document.body.appendChild(modal);

    const groupSelect = modal.querySelector('#broadcast-group-select') as HTMLSelectElement;
    const talkSelect = modal.querySelector('#broadcast-group-talk-select') as HTMLSelectElement;
    const preview = modal.querySelector('#broadcast-group-preview') as HTMLElement;
    const members = (): string[] => [...new Set(resolveContactGroupUserIds(deps.getKnownPeople(), groupSelect.value, deps.getBlockedUserIds()))]
      .filter((id) => id !== deps.getCurrentUserId());
    let counted: string[] = [];
    const showCount = (): void => {
      counted = members();
      preview.textContent = deps.tf(counted.length === 1 ? 'broadcastGroupPreviewOne' : 'broadcastGroupPreview', { count: counted.length });
    };
    groupSelect.addEventListener('change', showCount);
    showCount();

    let deactivate = () => {};
    const close = () => { deactivate(); modal.remove(); };
    deactivate = activateModalAccessibility(modal, { initialFocus: talkSelect, onEscape: close });
    modal.querySelector('[data-testid="broadcast-group-cancel"]')?.addEventListener('click', close);
    modal.addEventListener('click', (event) => {
      if (event.target === modal) close();
    });
    modal.querySelector('[data-testid="broadcast-group-confirm"]')?.addEventListener('click', () => {
      const userIds = members();
      // The number on screen is what was agreed to.
      if (userIds.length !== counted.length || userIds.some((id, index) => id !== counted[index])) {
        showCount();
        deps.showNotification(deps.t('broadcastGroupChanged'), 'info');
        return;
      }
      if (userIds.length === 0) {
        deps.showNotification(deps.t('broadcastGroupEmpty'), 'info');
        return;
      }
      if (!talkIds().includes(talkSelect.value)) {
        deps.showNotification(deps.t('broadcastGroupTalkUnavailable'), 'warning');
        close();
        return;
      }
      deps.emit('broadcastToContactGroup', {
        talkId: talkSelect.value,
        members: userIds.map((userId) => ({ userId, stageName: deps.getPeerStageName(userId) })),
      });
      close();
    });
  };

  return {
    broadcastPendingTalksOnRoomEntry,
    broadcastPendingTalksToMembers,
    getPendingBroadcastTalkIds,
    getUnsentTalkIds,
    getUnsentTalkReceiverIds,
    showBroadcastToGroupDialog,
  };
}
