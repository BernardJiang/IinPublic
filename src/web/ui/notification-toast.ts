import type { UiTranslationKey } from './ui-translations';

export type NotificationOptions = {
  durationMs?: number;
  persistent?: boolean;
  conversationId?: string;
  contentFilter?: string;
  peerId?: string;
  peerName?: string;
  retry?: () => void;
  safetyToast?: 'pre-send' | 'post-match';
};

export type ShowNotificationDeps = {
  isSuppressedForE2e: () => boolean;
  t: (key: UiTranslationKey) => string;
  openConversation: (conversationId: string) => void;
  navigateToPerson: (person: { type: 'person'; id: string; name: string }) => void;
};

function isMatchMessage(message: string, options: NotificationOptions | undefined, deps: ShowNotificationDeps): boolean {
  return options?.persistent ??
    (message.startsWith(deps.t('talksMatchNoticePrefix')) ||
      message === deps.t('responseMatch') ||
      message === deps.t('responseMatchAuto'));
}

const PHONE_WIDTH = 767;

/**
 * Where notices stand (UI-3). On a phone's main pages: just above the bottom navigation, so the
 * first rows stay free for a tap or swipe. Over an open window: below that window's own title. On
 * a wide window: below the app bar, at the right.
 */
export function placeNotifications(): void {
  const items = Array.from(document.querySelectorAll<HTMLElement>('.notification'));
  if (!items.length) return;
  const navTop = document.querySelector('.bottom-nav')?.getBoundingClientRect().top ?? 0;
  const under = navTop > 0 ? document.elementsFromPoint?.(window.innerWidth / 2, navTop + 12).find((el) => !el.closest('.notification')) : undefined;
  const onMainPage = !!under?.closest('.bottom-nav');
  if (window.innerWidth <= PHONE_WIDTH && onMainPage) {
    let bottom = Math.round(window.innerHeight - navTop) + 8;
    for (const item of items) {
      item.style.top = 'auto';
      item.style.bottom = `${bottom}px`;
      bottom += item.offsetHeight + 6;
    }
    return;
  }
  const openWindow = onMainPage ? null : under?.closest<HTMLElement>('.modal-overlay, .peer-detail-overlay, .conversation-detail-overlay');
  const title = openWindow?.querySelector('.modal-header, .app-bar') ?? document.getElementById('top-header');
  let top = Math.round(title?.getBoundingClientRect().bottom ?? 0) + 4;
  // Beside the keyboard of a phone on its side the bars are gone, and the field needs the room below.
  if (top <= 4 && !document.body.classList.contains('keyboard-open')) top = 62;
  for (const item of items) {
    item.style.bottom = 'auto';
    item.style.top = `${top}px`;
    top += item.offsetHeight + 6;
  }
}

/** `slideIn` in main.css, and a little more. */
const SLIDE_MS = 350;
let pressing = false;
const afterPress: Array<() => void> = [];

if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', () => { pressing = true; }, { capture: true, passive: true });
  for (const type of ['pointerup', 'pointercancel'] as const) {
    document.addEventListener(type, (event) => {
      pressing = false;
      // Some touch browsers deliver the click in a later task (pointer-redraw.ts).
      if (afterPress.length) setTimeout(runAfterPress, event.pointerType === 'touch' ? 400 : 0);
    }, { capture: true, passive: true });
  }
  // The bars take their new sizes first.
  window.addEventListener('resize', () => requestAnimationFrame(placeNotifications));
}

function runAfterPress(): void {
  if (pressing) return;
  for (const run of afterPress.splice(0)) run();
}

/**
 * What comes or goes under a finger takes its tap: the browser gives the click neither to what was pressed nor to what
 * was let go on. A notice sliding over a row did that (TEST-12).
 */
function whenNothingIsPressed(run: () => void): void {
  if (pressing) afterPress.push(run);
  else run();
}

/** A notice raised together with the window it belongs to is not an old one. */
const SAME_MOMENT_MS = 300;
let windowWatch: MutationObserver | null = null;

/**
 * A notice from the page before must not lie on the buttons of the window just opened (it took the
 * tap meant for the Broadcast button, 2026-12-24): a plain one goes away, one that asks for
 * something (a match, a message, an error) moves below the window's title.
 */
function watchForWindows(): void {
  if (windowWatch || typeof MutationObserver === 'undefined') return;
  windowWatch = new MutationObserver((records) => {
    const opened = records.some((record) => Array.from(record.addedNodes)
      .some((node) => (node as Element).classList?.contains('modal-overlay')));
    if (opened) {
      for (const item of Array.from(document.querySelectorAll<HTMLElement>('.notification:not([data-keep])'))) {
        if (Date.now() - Number(item.dataset.shownAt) > SAME_MOMENT_MS) item.remove();
      }
      placeNotifications();
    }
    if (!document.querySelector('.notification')) {
      windowWatch?.disconnect();
      windowWatch = null;
    }
  });
  windowWatch.observe(document.body, { childList: true });
}

/**
 * Click-to-dismiss toast (redesign §4/§9, TODO §CC/§P/N1/N2a/N6): a Match! notice navigates to
 * its conversation on click, a DM-arrival notice navigates to the sender via the same 'person'
 * graph-node destination every other click-to-a-person surface uses, and a retry-capable toast
 * re-attempts its failed action instead of just dismissing. Every toast auto-dismisses — Match!
 * after 8s, "no talks to broadcast" and a retryable toast after longer windows, everything else
 * after 3s.
 */
export function showNotification(
  message: string,
  type: 'success' | 'error' | 'info' | 'warning' = 'info',
  options: NotificationOptions | undefined,
  deps: ShowNotificationDeps,
): void {
  if (deps.isSuppressedForE2e()) return;
  let earlier = 0;

  if (isMatchMessage(message, options, deps)) {
    // Several matches at once are one notice: the latest, and how many came before it (UI-3).
    const shown = document.querySelector<HTMLElement>('.notification[data-match-notification]');
    if (shown && shown.dataset.message !== message) {
      shown.remove();
      earlier = Number(shown.dataset.earlier || 0) + 1;
    }
  }

  const visible = Array.from(document.querySelectorAll<HTMLElement>('.notification'));
  const duplicate = visible.find((item) => item.dataset.message === message && item.classList.contains(type));
  if (duplicate) return;
  // Keep the app usable during event bursts. Two notices give useful context without covering
  // an entire phone screen; the oldest rolls away when a third arrives.
  while (visible.length >= 2) {
    visible.shift()?.remove();
  }

  const notification = document.createElement('div');
  notification.className = `notification ${type}`;
  notification.textContent = earlier ? `${message} (+${earlier})` : message;
  notification.dataset.message = message;
  if (earlier) notification.dataset.earlier = String(earlier);
  // Content-filter toasts (redesign §9) carry a marker so E2E can assert the
  // send/receive block without matching on translated text.
  if (options?.contentFilter) {
    notification.dataset.contentFilterNotification = options.contentFilter;
  }
  // FR-FIN-1 safety-reminder toasts (TODO §CC): marker so E2E can assert the
  // once-per-day cooldown without matching on translated text.
  if (options?.safetyToast) {
    notification.dataset.safetyToast = options.safetyToast;
  }

  // Match! notices keep their marker attribute (E2E asserts on it) but are no longer
  // durable: every toast auto-dismisses — Match! after 8s, everything else after 3s
  // (redesign §4, rule G1). `options.persistent` stays as a caller override for the
  // marker only — e.g. the "can now chat" banner starts with the Match! prefix but is
  // an ordinary toast.
  const isMatchNotification = isMatchMessage(message, options, deps);
  if (isMatchNotification) {
    notification.dataset.matchNotification = 'true';
  }
  // All toasts are click-to-dismiss; a Match! toast with a conversation navigates to it
  // on click (rule N6). A DM-arrival toast (TODO §N1) navigates through the graph-node
  // dispatcher's 'person' destination instead — the same "land on ⟨Conv⟩ with ⟨User⟩
  // underneath" convention every other click-to-a-person surface uses (N2a), so N2/N3/O
  // can all reuse this one settled destination rather than each picking their own. A
  // retry-capable toast (TODO §P) re-attempts the failed lookup on click instead of just
  // dismissing — real recovery, not a copy that promises retry it doesn't perform.
  notification.style.cursor = 'pointer';
  if (options?.retry) notification.dataset.retryable = 'true';
  notification.addEventListener('click', () => {
    if (document.body.contains(notification)) document.body.removeChild(notification);
    // A toast about a conversation (a Match!, a new message) opens that conversation: since
    // OPEN-94 a person link only opens the person page, which hid the message just announced.
    if (options?.conversationId) {
      deps.openConversation(options.conversationId);
    } else if (options?.peerId) {
      deps.navigateToPerson({ type: 'person', id: options.peerId, name: options.peerName || '' });
    } else if (options?.retry) {
      options.retry();
    }
  });

  notification.dataset.shownAt = String(Date.now());
  if (isMatchNotification || type === 'error' || type === 'warning'
    || options?.conversationId || options?.peerId || options?.retry || options?.safetyToast) notification.dataset.keep = 'true';
  // While it slides in, a tap is meant for what lies there.
  notification.style.pointerEvents = 'none';
  setTimeout(() => whenNothingIsPressed(() => { notification.style.pointerEvents = ''; }), SLIDE_MS);
  document.body.appendChild(notification);
  placeNotifications();
  watchForWindows();

  const hideAfter = options?.durationMs ?? (isMatchNotification
    ? 8000
    : message === deps.t('chatroomNoTalksToBroadcast')
      ? 10000
      : options?.retry
        ? 8000
        : 3000);
  setTimeout(() => whenNothingIsPressed(() => notification.remove()), hideAfter);
}
