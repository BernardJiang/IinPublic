/**
 * Groups on the Talks tab (owner, 2026-12-24): tags and Talks put together under one name, one level
 * deep, as Android groups app icons. A group is only how my own list is arranged: it is a setting on
 * this device, never part of a Talk, never sent, and it changes nothing about answering or matching.
 */
import { settingsStorage } from '../services/core-storage';
import { talkContentKey } from './talk-content-key';

const TALK_GROUPS_KEY = 'iinpublic_talk_groups_v1';
export const TALK_GROUP_NAME_MAX = 40;

export interface TalkGroup {
  id: string;
  name: string;
  /** Each member under every id it is known by: a tag's row gets another id when I like it. */
  members: string[][];
}

export function readTalkGroups(): TalkGroup[] {
  try {
    const parsed: unknown = JSON.parse(settingsStorage.getItem(TALK_GROUPS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((group) => group && typeof group.id === 'string' && typeof group.name === 'string' && Array.isArray(group.members))
      .map((group) => ({ id: group.id, name: group.name, members: group.members.filter(Array.isArray).map((keys: unknown[]) => keys.map(String)) }));
  } catch {
    return [];
  }
}

/** A group nothing is left in goes away, like a folder on the home screen. */
function writeTalkGroups(groups: TalkGroup[]): void {
  settingsStorage.setItem(TALK_GROUPS_KEY, JSON.stringify(groups.filter((group) => group.members.length > 0)));
}

/** Every id a row is known by: its Talk's id, and its content's (the same before and after I like it). */
export function talkGroupKeys(talkId: string | undefined, identityKey: string | undefined, talk?: any): string[] {
  const keys = [talkId || '', String(identityKey || '').replace(/^(answered|ignored):/, '')];
  keys.push(talkContentKey(talk));
  return [...new Set(keys.filter(Boolean))];
}

const isMember = (member: readonly string[], keys: readonly string[]): boolean => member.some((key) => keys.includes(key));

export function groupOf(keys: readonly string[]): TalkGroup | undefined {
  return readTalkGroups().find((group) => group.members.some((member) => isMember(member, keys)));
}

/** Puts rows into a group (null: into none). A row is in one group at most. */
export function moveToTalkGroup(rows: string[][], groupId: string | null): void {
  const groups = readTalkGroups().map((group) => ({
    ...group,
    members: group.members.filter((member) => !rows.some((keys) => isMember(member, keys))),
  }));
  groups.find((group) => group.id === groupId)?.members.push(...rows);
  writeTalkGroups(groups);
}

/** A new group; a name already in use adds to that group. Returns its id. */
export function createTalkGroup(name: string, rows: string[][]): string {
  const label = name.trim().slice(0, TALK_GROUP_NAME_MAX);
  const groups = readTalkGroups();
  const id = groups.find((group) => group.name.toLowerCase() === label.toLowerCase())?.id ?? `group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  if (!groups.some((group) => group.id === id)) {
    settingsStorage.setItem(TALK_GROUPS_KEY, JSON.stringify([...groups, { id, name: label, members: [] }]));
  }
  moveToTalkGroup(rows, id);
  return id;
}

export function renameTalkGroup(id: string, name: string): void {
  const label = name.trim().slice(0, TALK_GROUP_NAME_MAX);
  if (label) writeTalkGroups(readTalkGroups().map((group) => (group.id === id ? { ...group, name: label } : group)));
}

export function dissolveTalkGroup(id: string): void {
  writeTalkGroups(readTalkGroups().filter((group) => group.id !== id));
}

/** Splits a list into its groups (those with a row in the list, in their own order) and the rest. */
export function splitByTalkGroup<T>(rows: readonly T[], keysOf: (row: T) => string[]): { groups: Array<{ group: TalkGroup; rows: T[] }>; rest: T[] } {
  const groups = readTalkGroups();
  if (groups.length === 0) return { groups: [], rest: [...rows] };
  const groupByKey = new Map<string, string>();
  for (const group of groups) for (const member of group.members) for (const key of member) groupByKey.set(key, group.id);
  const inGroup = new Map<string, T[]>();
  const rest: T[] = [];
  for (const row of rows) {
    const id = keysOf(row).map((key) => groupByKey.get(key)).find(Boolean);
    if (!id) rest.push(row);
    else inGroup.set(id, [...(inGroup.get(id) ?? []), row]);
  }
  return { groups: groups.filter((group) => inGroup.has(group.id)).map((group) => ({ group, rows: inGroup.get(group.id)! })), rest };
}
