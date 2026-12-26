import type { UiTranslationKey } from './ui-translations';
import { shownName } from './person-names';

export type DisplayIncomingTalkDeps = {
  showNotification: (message: string, type: 'success' | 'error' | 'info' | 'warning') => void;
  tf: (key: UiTranslationKey, vars: Record<string, string | number>) => string;
  flashMemberForNewTalk: (authorId: string) => void;
  refreshTalksListIfActive: () => void;
};

export type IncomingTalkNotice = {
  id: string;
  title: string;
  authorName: string;
  type: string;
  questionCount: number;
  timestamp: string;
  isOwnTalk: boolean;
  fullTalk: any;
  autoAnsweredByChatbot?: boolean;
  silentUpdate?: boolean;
};

/** A predicted automatic answer can fail; surface the question when it does. */
export async function notifyIfChatbotFailed(
  reply: Promise<string>, notice: IncomingTalkNotice,
  notify: (talk: IncomingTalkNotice) => void, log: (error: unknown) => void,
): Promise<void> {
  let failed: boolean;
  try { failed = await reply === 'failed'; }
  catch (error) { log(error); failed = true; }
  if (failed && notice.autoAnsweredByChatbot && !notice.silentUpdate) {
    notify({ ...notice, autoAnsweredByChatbot: false });
  }
}

/**
 * Notifies of an incoming talk (unless it's the user's own) and flashes the author's member-list
 * icon; refreshes the Talks tab if it's currently active. Never auto-saves to `myTalks` — the
 * backend `incomingTalkClusters` index is relied on instead.
 */
export function displayIncomingTalk(
  talk: IncomingTalkNotice,
  deps: DisplayIncomingTalkDeps,
): void {
  if (!talk.isOwnTalk && !talk.silentUpdate) {
    const message = deps.tf(
      talk.autoAnsweredByChatbot ? 'talksAutoAnsweredNotification' : 'newTalkNotification',
      { name: shownName(talk.fullTalk?.authorId, talk.authorName), title: talk.title },
    );
    deps.showNotification(message, 'info');
    // Android should interrupt the user only when their answer is still needed.
    if (!talk.autoAnsweredByChatbot) notifyNativeWhileHidden(message);
    const authorId = talk.fullTalk?.authorId;
    if (authorId) deps.flashMemberForNewTalk(authorId);
  }

  const talksTab = document.getElementById('tab-talks');
  if (talksTab?.classList.contains('active')) {
    deps.refreshTalksListIfActive();
  }
}

/**
 * OPEN-38: on Android the page may still be alive (screen off, app in the background) when a
 * Talk arrives, but an in-page toast is invisible then. Hand the message to the native shell,
 * which posts its system notification only while the app is not in the foreground
 * (MainActivity.isInForeground). The page can't judge that itself: the WebView is never paused,
 * so `document.visibilityState` stays "visible" with the screen off (seen on the C10). A frozen
 * page is covered by the service's own mailbox watch. No-op in browsers and older builds.
 */
export function notifyNativeWhileHidden(message: string): void {
  const bridge = (window as unknown as { IinPublicNearby?: { notifyNewActivity?: (text: string) => void } }).IinPublicNearby;
  if (typeof bridge?.notifyNewActivity !== 'function') return;
  try {
    bridge.notifyNewActivity(message.replace(/^\p{Extended_Pictographic}\s*/u, ''));
  } catch {
    /* native shell without the method */
  }
}
