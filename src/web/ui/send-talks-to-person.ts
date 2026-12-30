/**
 * 📤 on a person page. A tap sends everything new of mine with Broadcast on, as meeting them would.
 * Holding it lists my Talks with Broadcast off: those reach nobody by themselves, so they are the
 * only ones worth picking by hand (owner, 2026-12-25).
 */
import { resolveExpiresAtMs } from '../../core/broadcast-selection';
import { talkOwedToPeer } from '../services/exchange-state';
import { activateModalAccessibility } from './modal-accessibility';
import { shownName } from './person-names';
import { escapeHtml } from './ui-formatters';
import { appBarIcon } from './app-bar-icons';
import type { UiTranslationKey } from './ui-translations';

export type SendTalksDeps = {
  getMyTalks: () => Record<string, any>;
  registerTalkForPeer: (talkId: string, talkData: any, peerId: string, peerName: string) => Promise<void>;
  showNotification?: (message: string, type: 'info') => void;
  text: (key: UiTranslationKey) => string;
  /** Something was sent: the page's history has a new row. */
  sent: () => void;
};

type MyTalk = { talkId: string; title: string; body: any; owed: boolean };

function fill(text: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce((label, [key, value]) => label.replace(`{${key}}`, () => String(value)), text);
}

/**
 * My Talks that have not expired. `owed` is the check every send path uses (the device graph's
 * exchange index): a Talk this person already got through a room broadcast is not owed again.
 */
function myTalksFor(peerId: string, myTalks: Record<string, any>, broadcast: 'on' | 'off'): MyTalk[] {
  return Object.entries(myTalks).flatMap(([talkId, talk]) => {
    if (talk?.role !== 'created' || !!talk.disabled !== (broadcast === 'off')) return [];
    const expiresAt = resolveExpiresAtMs(talk.expiresAt ?? talk.fullTalk?.expiresAt);
    if (Number.isFinite(expiresAt) && Date.now() > expiresAt) return [];
    const body = talk.fullTalk || talk;
    return [{ talkId, title: String(talk.title || body.title || talkId), body, owed: talkOwedToPeer(peerId, talkId, body) }];
  });
}

export function showSendTalksState(button: HTMLElement, icon: 'broadcast' | 'pending' | 'done', label: string): void {
  button.innerHTML = `${appBarIcon(icon)}<span class="app-bar-btn-label">${escapeHtml(label)}</span>`;
  button.title = label;
  button.setAttribute('aria-label', label);
}

/** Sends them one after the other; one that fails does not stop the others. */
async function sendTalks(talks: MyTalk[], peerId: string, peerName: string, deps: SendTalksDeps): Promise<number> {
  let sent = 0;
  for (const talk of talks) {
    try {
      await deps.registerTalkForPeer(talk.talkId, talk.body, peerId, peerName);
      sent += 1;
    } catch { /* the count tells */ }
  }
  if (sent > 0) deps.sent();
  return sent;
}

const sentMessage = (sent: number, text: SendTalksDeps['text']): string => (sent > 0
  ? fill(text(sent === 1 ? 'peerSentTalkOne' : 'peerSentTalks'), { count: sent })
  : text('peerNothingNewToSend'));

export async function sendMyTalksToPerson(peerId: string, peerName: string, deps: SendTalksDeps, button: HTMLButtonElement): Promise<void> {
  const myTalks = deps.getMyTalks();
  const on = myTalksFor(peerId, myTalks, 'on');
  const owed = on.filter((talk) => talk.owed);
  button.disabled = true;
  if (owed.length > 0) showSendTalksState(button, 'pending', deps.text('peerSending'));
  const sent = await sendTalks(owed, peerId, peerName, deps);
  const message = [
    owed.length === 0 ? deps.text(on.length > 0 ? 'peerAllTalksSent' : 'peerNoEligibleTalks') : sentMessage(sent, deps.text),
    // Those are left out on purpose: say where they are.
    ...(myTalksFor(peerId, myTalks, 'off').some((talk) => talk.owed) ? [deps.text('peerHoldForOffTalks')] : []),
  ].join('. ');
  button.disabled = false;
  // The AppBar has room for an icon only: ✓ there, the words in a notification.
  showSendTalksState(button, 'done', message);
  deps.showNotification?.(message, 'info');
  setTimeout(() => { if (!button.disabled) showSendTalksState(button, 'broadcast', deps.text('peerSendMyTalks')); }, 3000);
}

export function showOffTalksPicker(peerId: string, peerName: string, deps: SendTalksDeps): void {
  document.getElementById('peer-send-picker-modal')?.remove();
  const talks = myTalksFor(peerId, deps.getMyTalks(), 'off').sort((a, b) => Number(b.owed) - Number(a.owed) || a.title.localeCompare(b.title));
  const modal = document.createElement('div');
  modal.id = 'peer-send-picker-modal';
  modal.className = 'modal-overlay';
  modal.innerHTML = `
    <div class="modal-content send-picker" role="dialog" aria-modal="true" aria-labelledby="send-picker-title">
      <div class="modal-header">
        <h2 class="modal-title" id="send-picker-title">${escapeHtml(fill(deps.text('peerSendTalksTo'), { name: shownName(peerId, peerName) }))}</h2>
        <button type="button" class="close-button" id="close-send-picker" aria-label="${escapeHtml(deps.text('close'))}">&times;</button>
      </div>
      <p class="send-picker-note">${escapeHtml(deps.text(talks.length ? 'peerSelectTalks' : 'peerNoOffTalks'))}</p>
      <div class="send-picker-list">${talks.map((talk) => `
        <label class="send-picker-row${talk.owed ? '' : ' is-sent'}" data-talk-id="${escapeHtml(talk.talkId)}">
          <input type="checkbox" class="send-picker-cb" data-talk-id="${escapeHtml(talk.talkId)}"${talk.owed ? '' : ' disabled'}>
          <span>${escapeHtml(talk.title)}</span>
          ${talk.owed ? '' : `<small>${escapeHtml(deps.text('peerOmitAlreadySent'))}</small>`}
        </label>`).join('')}</div>
      ${talks.some((talk) => talk.owed) ? `<button type="button" class="btn primary-btn" id="confirm-send-picker" disabled>📤 ${escapeHtml(deps.text('peerSendSelected'))}</button>` : ''}
    </div>`;
  document.body.appendChild(modal);
  const confirm = modal.querySelector<HTMLButtonElement>('#confirm-send-picker');
  let deactivate = (): void => {};
  const close = (): void => { deactivate(); modal.remove(); };
  deactivate = activateModalAccessibility(modal, { onEscape: close });
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); });
  modal.querySelector('#close-send-picker')?.addEventListener('click', close);
  const picked = (): MyTalk[] => {
    const ids = new Set(Array.from(modal.querySelectorAll<HTMLInputElement>('.send-picker-cb:checked')).map((box) => box.dataset.talkId));
    return talks.filter((talk) => ids.has(talk.talkId));
  };
  modal.addEventListener('change', () => { if (confirm) confirm.disabled = picked().length === 0; });
  confirm?.addEventListener('click', () => {
    const chosen = picked();
    close();
    void sendTalks(chosen, peerId, peerName, deps).then((sent) => deps.showNotification?.(sentMessage(sent, deps.text), 'info'));
  });
}
