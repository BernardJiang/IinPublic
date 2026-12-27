/**
 * The phone's Back key does what ‹ does (UI-18): it leaves the topmost thing on screen, one at a
 * time, and only on a tab's first page does it leave the app. The Android window asks
 * `__iinpublic_goBack()` (MainActivity.kt); in a browser, one history entry of our own is under the
 * page, so the browser's Back comes here first.
 */
import { setAppBarOverflowOpen } from './app-bar-overflow';

function shown(element: HTMLElement | null): element is HTMLElement {
  if (!element?.isConnected) return false;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node.hidden || getComputedStyle(node).display === 'none') return false;
  }
  return true;
}

/** What closes a dialog: its ✕ or ‹, else its Cancel or Close; a dialog without any is not left. */
function closeDialog(dialog: HTMLElement): boolean {
  const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).filter((button) => shown(button) && !button.disabled);
  const button = buttons.find((candidate) => candidate.matches('.app-bar-back-btn, .close-button'))
    ?? buttons.find((candidate) => /(^|-)(close|cancel|later)(-|$)/.test(candidate.id));
  if (button) button.click();
  else dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  return !shown(dialog);
}

/** The ‹ of what lies on top, topmost first. */
const BACK_BUTTONS = [
  ['media-lightbox', 'media-lightbox-close'],
  ['conversation-media-gallery', 'back-from-media'],
  ['conversation-detail-overlay', 'back-from-conversation'],
  ['peer-detail-overlay', 'back-from-peer-detail'],
  ['graph-back-btn', 'graph-back-btn'],
  ['back-to-chatrooms', 'back-to-chatrooms'],
  ['back-to-settings-menu', 'back-to-settings-menu'],
  ['back-to-contacts-list', 'back-to-contacts-list'],
] as const;

/** One step back; false when there is nothing to leave but the app. */
export function goBackOnce(): boolean {
  const dialog = Array.from(document.querySelectorAll<HTMLElement>('.modal-overlay')).filter(shown).at(-1);
  if (dialog) return closeDialog(dialog);
  const menu = Array.from(document.querySelectorAll<HTMLElement>('.app-bar-overflow-panel.open')).filter(shown).at(-1);
  if (menu) {
    setAppBarOverflowOpen(menu, false, menu.contains(document.activeElement));
    return true;
  }
  for (const [coverId, buttonId] of BACK_BUTTONS) {
    if (!shown(document.getElementById(coverId))) continue;
    document.getElementById(buttonId)?.click();
    return true;
  }
  return false;
}

const GUARD = 'iinpublicBack';

export function bindBackKey(target: Window = window): void {
  (target as unknown as Record<string, unknown>).__iinpublic_goBack = goBackOnce;
  // The Android window asks by itself.
  if ((target as unknown as Record<string, unknown>).IinPublicNearby) return;
  const guarded = (): boolean => !!(target.history.state as Record<string, unknown> | null)?.[GUARD];
  const guard = (): void => {
    if (!guarded()) target.history.pushState({ ...target.history.state, [GUARD]: true }, '');
  };
  // A browser skips entries made without the user's touch, so the first touch makes ours.
  target.document.addEventListener('click', guard, { capture: true });
  target.addEventListener('popstate', () => {
    if (guarded()) return;
    if (goBackOnce()) guard();
    else target.history.back();
  });
}
