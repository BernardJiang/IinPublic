/**
 * The user tapped Android's match alert (`MailboxWatcher.kt`): show who matched, not just the app.
 * One person: their conversation, in the Talk that matched last. Several people: Contacts. The
 * window may still be starting, and the conversation arrives with the device's data: wait for it,
 * unless the user has begun to do something else.
 */
export type OpenedMatch = { userId: string; talkId: string; people: number };

const WAIT_MS = 30_000;
const LOOK_EVERY_MS = 200;

type Ports = {
  ready: () => boolean;
  conversations: () => Readonly<Record<string, { otherUserId?: string }>>;
  openConversation: (conversationId: string, talkId: string) => void;
  openContacts: () => void;
};

/** What Android kept from the tapped alert, given once. */
export function takeOpenedMatch(win: unknown = window): OpenedMatch | null {
  try {
    const raw = (win as { IinPublicNearby?: { takeOpenedMatch?: () => string } }).IinPublicNearby?.takeOpenedMatch?.();
    const match = raw ? JSON.parse(raw) as Partial<OpenedMatch> : null;
    if (!match || typeof match.userId !== 'string' || !match.userId) return null;
    return { userId: match.userId, talkId: String(match.talkId ?? ''), people: Number(match.people) || 1 };
  } catch {
    return null;
  }
}

export function registerOpenedMatch(ports: Ports): void {
  let stop = (): void => undefined;
  const look = (): void => {
    const match = takeOpenedMatch();
    if (!match) return;
    stop();
    const until = Date.now() + WAIT_MS;
    const tryOpen = (): void => {
      if (!ports.ready()) {
        if (Date.now() > until) stop();
        return;
      }
      const conversationId = match.people > 1 ? undefined
        : Object.entries(ports.conversations()).find(([, row]) => row?.otherUserId === match.userId)?.[0];
      if (!conversationId && match.people === 1 && Date.now() <= until) return;
      stop();
      performance.mark?.('iinpublic-opened-match'); // since the window began to load (native-app/55)
      if (conversationId) ports.openConversation(conversationId, match.talkId);
      else ports.openContacts();
    };
    const timer = setInterval(tryOpen, LOOK_EVERY_MS);
    stop = () => {
      clearInterval(timer);
      window.removeEventListener('pointerdown', stop, true);
    };
    window.addEventListener('pointerdown', stop, true);
    tryOpen();
  };
  window.addEventListener('iinpublic-native-resume', look);
  look();
}
