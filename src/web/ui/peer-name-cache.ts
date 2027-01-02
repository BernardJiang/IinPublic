import { setMyConversations } from './my-conversations-storage';
import { appStorage } from '../services/core-storage';
const PEER_NAME_CACHE_KEY = 'peerNameCache';

/** Read for every person of a list each time it is drawn: parsed again only when the stored text is another (BUG-63). */
let parsed: { raw: string; names: Readonly<Record<string, string>> } | undefined;

export function getPeerNameCache(): Readonly<Record<string, string>> {
  try {
    const raw = appStorage.getItem(PEER_NAME_CACHE_KEY);
    if (!raw) return {};
    if (parsed?.raw !== raw) parsed = { raw, names: JSON.parse(raw) as Record<string, string> };
    return parsed.names;
  } catch {
    return {};
  }
}

/**
 * Caches a peer's latest known stage name and self-heals stored conversation records: a
 * conversation embeds the peer name captured at match time, so when a fresher name resolves
 * (e.g. a rename observed via the live roster), sync it into stored conversations too — the
 * conversation list, contact derivation, and anything else reading `myConversations` from
 * localStorage all converge on the current name.
 */
export function rememberPeerName(
  userId: string,
  stageName: string,
  getMyConversations: () => Record<string, any>,
): void {
  const trimmedId = String(userId || '').trim();
  const trimmedName = String(stageName || '').trim();
  if (!trimmedId || !trimmedName) return;
  const cache = getPeerNameCache();
  if (cache[trimmedId] === trimmedName) return;
  const names = { ...cache, [trimmedId]: trimmedName };
  const raw = JSON.stringify(names);
  appStorage.setItem(PEER_NAME_CACHE_KEY, raw);
  parsed = { raw, names };
  try {
    const conversations = getMyConversations();
    let changed = false;
    for (const conversation of Object.values(conversations)) {
      if (
        conversation &&
        conversation.otherUserId === trimmedId &&
        conversation.supportChannel !== true &&
        conversation.otherUserName !== trimmedName
      ) {
        conversation.otherUserName = trimmedName;
        changed = true;
      }
    }
    if (changed) setMyConversations(conversations);
  } catch {
    /* name sync is best-effort — never break the caller's render */
  }
}
