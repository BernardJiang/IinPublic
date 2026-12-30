import { smallAvatarHtml } from './avatar-marks';

/**
 * Where a tap on the map's people leads (owner 2026-12-25): my star opens Me, one person opens their
 * page, with or without a ♥. An icon with a number zooms in while that separates the people; when
 * they share one point it lists their names, and a name opens that person's page.
 */
export type MapPeopleSource = {
  stageName: (userId: string) => string | undefined;
  openMe: () => void;
  openPerson: (userId: string, stageName: string) => void;
  openTalks: (userId: string, stageName: string) => void;
  text: {
    matches: (count: number) => string;
    talks: (count: number) => string;
    talksWith: (name: string) => string;
    openTalks: string;
  };
};

/** Two people, drawn in the text colour of the icon they stand in. */
export const PEOPLE_ICON = '<svg class="chatroom-map-crowd-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">'
  + '<circle cx="9" cy="8" r="4"/><path d="M1 20c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5z"/>'
  + '<path d="M16 4.2a4 4 0 0 1 0 7.6z"/><path d="M18.8 20H23c0-3.5-2.3-5.7-5.6-6.3 1 1.7 1.5 3.8 1.4 6.3z"/></svg>';

/** The names behind one icon, each a link to the person's page. */
export function peopleListElement(
  people: ReadonlyArray<{ userId: string; stageName: string; matchCount: number; marksHtml: string }>,
  open: (userId: string, stageName: string) => void,
): HTMLDivElement {
  const list = document.createElement('div');
  list.className = 'chatroom-map-tile-card chatroom-map-people-list';
  list.setAttribute('data-testid', 'map-people-list');
  list.addEventListener('click', (event) => event.stopPropagation());
  list.addEventListener('dblclick', (event) => { event.preventDefault(); event.stopPropagation(); });
  // A wheel or a drag scrolls the names, not the map.
  for (const type of ['wheel', 'touchmove', 'pointerdown']) list.addEventListener(type, (event) => event.stopPropagation(), { passive: true });
  for (const person of people) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'chatroom-map-person';
    row.setAttribute('data-testid', 'map-person');
    row.dataset.userId = person.userId;
    row.innerHTML = smallAvatarHtml(person.stageName, person.marksHtml);
    const name = document.createElement('span');
    name.className = 'chatroom-map-person-name';
    name.textContent = person.stageName;
    row.appendChild(name);
    if (person.matchCount) {
      const matches = document.createElement('span');
      matches.className = 'chatroom-map-person-matches';
      matches.textContent = `♥ ${person.matchCount}`;
      row.appendChild(matches);
    }
    row.addEventListener('click', () => open(person.userId, person.stageName));
    list.appendChild(row);
  }
  return list;
}
