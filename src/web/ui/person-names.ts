/**
 * My nickname for a person stands wherever their stage name would (owner, 2026-12-25): the chat,
 * Talk rows, the map, Places and notices. Only what is shown changes: records, and everything sent
 * to others, keep the stage name.
 */
import type { KnownPerson } from '../../shared/types';

let readKnownPeople: () => readonly KnownPerson[] = () => [];

export function configurePersonNames(knownPeople: () => readonly KnownPerson[]): void {
  readKnownPeople = knownPeople;
}

export function nicknameOf(userId: string | undefined): string {
  if (!userId) return '';
  return String(readKnownPeople().find((person) => person.userId === userId)?.nickname || '').trim();
}

/** The name to show for this person: my nickname, else the name given. */
export function shownName(userId: string | undefined, name: string): string {
  return nicknameOf(userId) || name;
}
