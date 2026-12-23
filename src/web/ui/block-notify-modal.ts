import type { KnownPerson } from '../../shared/types';
import { listContactGroups, resolveContactGroupUserIds } from '../../shared/contact-groups';
import { formatContactGroupLabel } from './broadcast-controller';
import type { UiTranslationKey } from './ui-translations';

/** Structural subset of ContactsViewDeps this modal actually needs — narrow enough that
 *  user-detail-view.ts's app-bar quick-block button can reuse it without carrying the rest of
 *  ContactsViewDeps in its own deps type. */
export type BlockNotifyModalDeps = {
  getKnownPeople: () => KnownPerson[];
  isBlockedByMe: (userId: string) => boolean;
  escapeHtml: (text: string) => string;
  text: (key: UiTranslationKey) => string;
};

function formatText(deps: Pick<BlockNotifyModalDeps, 'text'>, key: UiTranslationKey, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (text, [name, value]) => text.replace(`{${name}}`, String(value)),
    deps.text(key),
  );
}

export type BlockNotifyResult = { groupId: string; recipientUserIds: string[] };

/**
 * Asks before a person is blocked: Block, Block and tell a group of contacts (only when there are
 * contacts), or Cancel. Resolves to null when cancelled — nothing is blocked then.
 * The opt-in friend-circle block signal is src/shared/block-signal.ts. Modeled on broadcast-controller.ts's showBroadcastToGroupDialog: same group
 * selector (listContactGroups/resolveContactGroupUserIds/formatContactGroupLabel), reused
 * rather than duplicated. `notify` holds the selected group id AND its already-narrowed recipient
 * list — the group id is what app.ts persists as this target's current share scope (a status,
 * not a one-time push; see src/shared/block-signal.ts's resolveSharedSignalsForContact), the
 * recipient list is who to notify right now. Absent if the blocker told no one.
 * Shared by contacts-view.ts's relationship-modal block button and user-detail-view.ts's
 * app-bar quick-block button.
 */
export function showBlockConfirmModal(deps: BlockNotifyModalDeps): Promise<{ notify?: BlockNotifyResult } | null> {
  return new Promise((resolve) => {
    const knownPeople = deps.getKnownPeople();
    const blockedUserIds = knownPeople
      .filter((person) => deps.isBlockedByMe(person.userId))
      .map((person) => person.userId);
    const groups = listContactGroups(knownPeople);
    const canNotify = knownPeople.length > 0;

    document.getElementById('block-notify-modal')?.remove();
    const modal = document.createElement('div');
    modal.id = 'block-notify-modal';
    modal.dataset.testid = 'block-notify-modal';
    modal.className = 'modal-overlay';
    modal.style.zIndex = '2000';
    const groupOptions = groups
      .map((group) => `<option value="${deps.escapeHtml(group.id)}">${deps.escapeHtml(formatContactGroupLabel(group, deps.text))} (${group.memberCount})</option>`)
      .join('');
    modal.innerHTML = `
      <div class="modal-content" style="max-width:420px;">
        <div class="modal-header"><h2 class="modal-title">${deps.text('blockConfirmTitle')}</h2></div>
        <p style="font-size:0.9em;color:var(--text-secondary);margin-top:6px;">${deps.text('blockConfirmBody')}</p>
        <p style="font-size:0.82em;color:var(--text-tertiary);margin-top:6px;">${deps.text('blockNotifySafetyResourceNote')}</p>
        ${canNotify ? `<p style="font-size:0.9em;color:var(--text-secondary);margin-top:14px;">${deps.text('blockNotifyModalBody')}</p>
        <label style="display:block;margin-top:10px;font-size:0.9em;">
          <span>${deps.text('blockNotifyPickGroup')}</span>
          <select id="block-notify-group-select" class="form-input" data-testid="block-notify-group-select">${groupOptions}</select>
        </label>
        <div id="block-notify-preview" style="margin-top:10px;font-size:0.88em;color:var(--text-secondary);" data-testid="block-notify-preview"></div>` : ''}
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" data-testid="block-cancel">${deps.text('cancel')}</button>
          ${canNotify ? `<button type="button" class="btn btn-secondary" data-testid="block-notify-confirm">${deps.text('blockNotifyConfirm')}</button>` : ''}
          <button type="button" class="btn btn-danger" data-testid="block-notify-skip">${deps.text('blockConfirm')}</button>
        </div>
      </div>`;
    document.body.appendChild(modal);

    const groupSelect = modal.querySelector<HTMLSelectElement>('#block-notify-group-select');
    const preview = modal.querySelector<HTMLElement>('#block-notify-preview');
    const selectedUserIds = () => groupSelect ? resolveContactGroupUserIds(knownPeople, groupSelect.value, blockedUserIds) : [];
    const updatePreview = () => {
      if (preview) preview.textContent = formatText(deps, 'blockNotifyPreview', { count: selectedUserIds().length });
    };
    groupSelect?.addEventListener('change', updatePreview);
    updatePreview();

    const finish = (result: { notify?: BlockNotifyResult } | null) => {
      modal.remove();
      resolve(result);
    };
    modal.querySelector('[data-testid="block-cancel"]')?.addEventListener('click', () => finish(null));
    modal.querySelector('[data-testid="block-notify-skip"]')?.addEventListener('click', () => finish({}));
    modal.addEventListener('click', (event) => {
      if (event.target === modal) finish(null);
    });
    modal.querySelector('[data-testid="block-notify-confirm"]')?.addEventListener('click', () => {
      if (groupSelect) finish({ notify: { groupId: groupSelect.value, recipientUserIds: selectedUserIds() } });
    });
  });
}
