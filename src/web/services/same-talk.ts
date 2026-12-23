/**
 * One Talk has several ids on this device: its content id (`qa_…`), and the id it travels under
 * in the graph — another one for each author of the same tag. A person's page that lists them as
 * they come shows one Talk several times, the extra ones without a title (GUI review 2026-12-23).
 */
export type SameTalk = {
  /** The same value for every id of one Talk; the id itself when nothing is known about it. */
  keyOf: (talkId: string) => string;
  titleOf: (talkId: string) => string;
  typeOf: (talkId: string) => string;
};

export function sameTalkIndex(myTalks: Record<string, any>, incomingRows: any[] = []): SameTalk {
  const keys = new Map<string, string>();
  const titles = new Map<string, string>();
  const types = new Map<string, string>();
  for (const row of incomingRows) {
    const key = String(row?.identityKey || '');
    if (!key) continue;
    if (row.title) titles.set(key, String(row.title));
    if (row.type) types.set(key, String(row.type));
    for (const talkId of [...Object.keys(row.talkIds || {}), String(row.latestTalkId || '')]) if (talkId) keys.set(talkId, key);
  }
  for (const [talkId, talk] of Object.entries(myTalks || {})) {
    const key = keys.get(talkId) ?? talkId;
    const title = String(talk?.title || talk?.fullTalk?.title || '');
    if (title) titles.set(key, title);
    if (talk?.type) types.set(key, String(talk.type));
    const graphId = String(talk?.fullTalk?.graphTalkId || '');
    if (graphId && !keys.has(graphId)) keys.set(graphId, key);
  }
  const keyOf = (talkId: string) => keys.get(talkId) ?? talkId;
  return { keyOf, titleOf: (talkId) => titles.get(keyOf(talkId)) ?? '', typeOf: (talkId) => types.get(keyOf(talkId)) ?? '' };
}

/**
 * The matched-Talk threads of a conversation: each Talk once, under the id that holds messages.
 * Two ids of one Talk that both hold messages both stay, so no message is out of reach.
 */
export function threadTalkIds(talkIds: string[], same: SameTalk, hasMessages: (talkId: string) => boolean): string[] {
  const groups = new Map<string, string[]>();
  for (const talkId of new Set(talkIds)) {
    const key = same.keyOf(talkId);
    groups.set(key, [...(groups.get(key) ?? []), talkId]);
  }
  return [...groups.values()].flatMap((ids) => {
    const used = ids.filter(hasMessages);
    return used.length ? used : [ids[0]];
  });
}
