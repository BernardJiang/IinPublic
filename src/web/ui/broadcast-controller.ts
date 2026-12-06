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
  getPeerName: (userId: string) => string;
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

  const showBroadcastToGroupDialog = (): void => {
    const knownPeople = deps.getKnownPeople();
    const groups = listContactGroups(knownPeople);
    const talkIds = deps.getGroupSendableTalkIds();
    if (talkIds.length === 0) {
      deps.showNotification(deps.t('chatroomNoTalksToBroadcast'), 'info');
      return;
    }
    const myTalks = deps.getMyTalks();

    document.getElementById('broadcast-group-modal')?.remove();
    const modal = document.createElement('div');
    modal.id = 'broadcast-group-modal';
    modal.dataset.testid = 'broadcast-group-modal';
    modal.className = 'modal-overlay';
    modal.style.zIndex = '2000';
    const groupOptions = groups
      .map((group) => `<option value="${escapeHtml(group.id)}">${escapeHtml(formatContactGroupLabel(group, deps.t))} (${group.memberCount})</option>`)
      .join('');
    const talkOptions = [...talkIds]
      .sort((a, b) => Number(Boolean(myTalks[b]?.disabled)) - Number(Boolean(myTalks[a]?.disabled)))
      .map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(myTalks[id]?.title || id)} — ${escapeHtml(deps.t(myTalks[id]?.disabled ? 'broadcastGroupOff' : 'broadcastGroupOn'))}</option>`)
      .join('');
    modal.innerHTML = `
      <div class="modal-content" role="dialog" aria-modal="true" aria-labelledby="broadcast-group-title" style="max-width:420px;">
        <div class="modal-header"><h2 id="broadcast-group-title" class="modal-title">${deps.t('broadcastGroupTitle')}</h2></div>
        <label style="display:block;margin-top:10px;font-size:0.9em;">
          <span>${deps.t('broadcastGroupPickGroup')}</span>
          <select id="broadcast-group-select" class="form-input" data-testid="broadcast-group-select">${groupOptions}</select>
        </label>
        <details style="margin-top:8px;">
          <summary>${deps.t('broadcastGroupAdditionalGroups')}</summary>
          <div id="broadcast-group-additional" data-testid="broadcast-group-additional"></div>
        </details>
        <label style="display:block;margin-top:10px;font-size:0.9em;">
          <span>${deps.t('broadcastGroupPickTalk')}</span>
          <select id="broadcast-group-talk-select" class="form-input" data-testid="broadcast-group-talk-select">${talkOptions}</select>
        </label>
        <div id="broadcast-group-preview" aria-live="polite" style="margin-top:10px;font-size:0.88em;color:var(--text-secondary);" data-testid="broadcast-group-preview"></div>
        <div id="broadcast-group-recipients-label">${deps.t('broadcastGroupChooseRecipients')}</div>
        <ul id="broadcast-group-recipients" data-testid="broadcast-group-recipients" style="max-height:160px;overflow:auto;"></ul>
        <div class="modal-actions">
          <button type="button" class="btn" data-testid="broadcast-group-cancel">${deps.t('captureConfirmDecline')}</button>
          <button type="button" class="btn primary-btn" data-testid="broadcast-group-confirm">${deps.t('conversationSend')}</button>
        </div>
      </div>`;
    document.body.appendChild(modal);

    const groupSelect = modal.querySelector('#broadcast-group-select') as HTMLSelectElement;
    const talkSelect = modal.querySelector('#broadcast-group-talk-select') as HTMLSelectElement;
    const preview = modal.querySelector('#broadcast-group-preview') as HTMLElement;
    const recipients = modal.querySelector('#broadcast-group-recipients') as HTMLElement;
    const additionalGroups = modal.querySelector('#broadcast-group-additional') as HTMLElement;
    const selectedGroupIds = new Set<string>();
    const eligibleUserIds = () => {
      const known = deps.getKnownPeople();
      const blocked = deps.getBlockedUserIds();
      const groupsToSend = [groupSelect.value, ...selectedGroupIds];
      return [...new Set(groupsToSend.flatMap((id) => resolveContactGroupUserIds(known, id, blocked)))]
        .filter((id) => id !== deps.getCurrentUserId());
    };
    const excludedUserIds = new Set<string>();
    let previewedEligibleIds: string[] = [];
    const updateCount = () => {
      const count = previewedEligibleIds.filter((id) => !excludedUserIds.has(id)).length;
      preview.textContent = deps.tf('broadcastGroupPreview', { count });
    };
    const updatePreview = () => {
      previewedEligibleIds = eligibleUserIds();
      updateCount();
      recipients.replaceChildren(...previewedEligibleIds.map((id) => {
        const item = document.createElement('li');
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = !excludedUserIds.has(id);
        checkbox.dataset.testid = 'broadcast-group-recipient';
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) excludedUserIds.delete(id);
          else excludedUserIds.add(id);
          updateCount();
        });
        label.append(checkbox, document.createTextNode(` ${deps.getPeerName(id)}`));
        item.append(label);
        return item;
      }));
    };
    const renderAdditionalGroups = () => {
      additionalGroups.replaceChildren(...groups.filter((group) => group.id !== groupSelect.value).map((group) => {
        const label = document.createElement('label');
        label.style.display = 'block';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = group.id;
        checkbox.dataset.testid = 'broadcast-group-additional-option';
        checkbox.checked = selectedGroupIds.has(group.id);
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) selectedGroupIds.add(group.id);
          else selectedGroupIds.delete(group.id);
          updatePreview();
        });
        label.append(checkbox, document.createTextNode(` ${formatContactGroupLabel(group, deps.t)} (${group.memberCount})`));
        return label;
      }));
    };
    groupSelect.addEventListener('change', () => {
      excludedUserIds.clear();
      selectedGroupIds.clear();
      renderAdditionalGroups();
      updatePreview();
    });
    renderAdditionalGroups();
    updatePreview();

    let deactivate = () => {};
    const close = () => { deactivate(); modal.remove(); };
    deactivate = activateModalAccessibility(modal, { initialFocus: groupSelect, onEscape: close });
    modal.querySelector('[data-testid="broadcast-group-cancel"]')?.addEventListener('click', close);
    modal.addEventListener('click', (event) => {
      if (event.target === modal) close();
    });
    modal.querySelector('[data-testid="broadcast-group-confirm"]')?.addEventListener('click', () => {
      const eligibleIds = eligibleUserIds();
      if (eligibleIds.length !== previewedEligibleIds.length || eligibleIds.some((id, index) => id !== previewedEligibleIds[index])) {
        updatePreview();
        deps.showNotification(deps.t('broadcastGroupChanged'), 'info');
        return;
      }
      const userIds = eligibleIds.filter((id) => !excludedUserIds.has(id));
      if (userIds.length === 0) {
        deps.showNotification(deps.t(eligibleIds.length ? 'broadcastGroupNoneSelected' : 'broadcastGroupEmpty'), 'info');
        return;
      }
      if (!deps.getGroupSendableTalkIds().includes(talkSelect.value)) {
        deps.showNotification(deps.t('broadcastGroupTalkUnavailable'), 'warning');
        close();
        return;
      }
      const members = userIds.map((userId) => ({ userId, stageName: deps.getPeerName(userId) }));
      deps.emit('broadcastToContactGroup', { talkId: talkSelect.value, members });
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
