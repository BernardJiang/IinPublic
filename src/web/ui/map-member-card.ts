/**
 * The map's profile card for the people at one dot (chatroom-map-view.ts places it): name, status,
 * public profile lines, and Message / Relationship / Talks / Travel actions.
 */

/** Brief profile shown on the map for a member of my room. */
export type RoomMemberSummary = {
  stageName: string;
  online: boolean;
  matched: boolean;
  traveler: boolean;
};

export type RoomMemberProfile = {
  headshot?: string | null;
  languages: string[];
  /** Public profile lines ("Q: A"), already filtered to what any viewer may see. */
  highlights: string[];
};

export type RoomMemberCardSource = {
  describe: (userId: string) => RoomMemberSummary;
  loadProfile?: (userId: string) => Promise<RoomMemberProfile | null>;
  message: (userId: string, stageName: string) => void;
  contact?: (userId: string, stageName: string) => void;
  matchText?: (count: number) => string;
  navigation?: {
    me: () => void;
    talks: (userId: string, stageName: string) => void;
    meText: string;
    relationshipText: string;
    talksText: string;
    travelText: string;
    countText: (count: number) => string;
    withText: (name: string) => string;
  };
  profile: (userId: string, stageName: string) => void;
  text: { message: string; profile: string; online: string; away: string; matched: string; traveler: string };
};

export type MemberCardHooks = {
  matchCount: (userId: string) => number;
  /** Close the card. */
  close: () => void;
  /** Stop the map from refitting to the list (the user is going somewhere). */
  stopFit: () => void;
  /** Travel to this dot's point; only for people outside my Nearby list. */
  travel?: () => void;
};

export function memberCardElement(source: RoomMemberCardSource, userIds: readonly string[], hooks: MemberCardHooks): HTMLDivElement {
  const card = document.createElement('div');
  card.className = 'chatroom-map-tile-card chatroom-map-member-card';
  card.setAttribute('data-testid', 'map-member-card');
  card.addEventListener('click', (event) => event.stopPropagation());
  card.addEventListener('dblclick', (event) => { event.preventDefault(); event.stopPropagation(); });
  for (const userId of userIds) {
    const summary = source.describe(userId);
    const row = document.createElement('div');
    row.className = 'chatroom-map-member';
    row.setAttribute('data-testid', 'map-member');
    row.dataset.userId = userId;
    const avatar = document.createElement('div');
    avatar.className = 'chatroom-map-member-avatar';
    avatar.textContent = summary.stageName.charAt(0).toUpperCase();
    const info = document.createElement('div');
    info.className = 'chatroom-map-member-info';
    const matchCount = hooks.matchCount(userId);
    const name = document.createElement(matchCount && source.contact ? 'button' : 'strong');
    name.textContent = matchCount ? `${summary.stageName} · ♥ ${matchCount}` : summary.stageName;
    if (name instanceof HTMLButtonElement) {
      name.type = 'button';
      name.className = 'chatroom-map-member-contact';
      name.addEventListener('click', () => { hooks.close(); source.contact?.(userId, summary.stageName); });
    }
    const status = document.createElement('span');
    status.className = 'chatroom-map-member-status';
    status.textContent = [
      summary.online ? source.text.online : source.text.away,
      summary.matched ? source.text.matched : '',
      summary.traveler ? `✈ ${source.text.traveler}` : '',
    ].filter(Boolean).join(' · ');
    const details = document.createElement('div');
    details.className = 'chatroom-map-member-details';
    details.setAttribute('data-testid', 'map-member-details');
    info.append(name, status, details);
    const actions = document.createElement('div');
    actions.className = 'chatroom-map-member-actions';
    const message = document.createElement('button');
    message.type = 'button';
    message.className = 'chatroom-map-tile-enter';
    message.setAttribute('data-testid', 'map-member-message');
    message.textContent = `💬 ${source.text.message}`;
    message.addEventListener('click', (event) => {
      event.stopPropagation();
      hooks.close();
      source.message(userId, summary.stageName);
    });
    const profile = document.createElement('button');
    profile.type = 'button';
    profile.className = 'chatroom-map-member-profile';
    profile.setAttribute('data-testid', 'map-member-profile');
    profile.textContent = `👤 ${source.navigation?.relationshipText ?? source.text.profile}`;
    profile.addEventListener('click', (event) => {
      event.stopPropagation();
      hooks.close();
      source.profile(userId, summary.stageName);
    });
    actions.append(message, profile);
    if (source.navigation) {
      const talks = document.createElement('button');
      talks.type = 'button';
      talks.className = 'chatroom-map-member-profile';
      talks.dataset.testid = 'map-member-talks';
      talks.textContent = source.navigation.talksText;
      talks.addEventListener('click', () => {
        hooks.close();
        hooks.stopFit();
        source.navigation!.talks(userId, summary.stageName);
      });
      actions.appendChild(talks);
      if (hooks.travel) {
        const travel = document.createElement('button');
        travel.type = 'button';
        travel.className = 'chatroom-map-member-profile';
        travel.dataset.testid = 'map-member-travel';
        travel.textContent = source.navigation.travelText;
        travel.addEventListener('click', hooks.travel);
        actions.appendChild(travel);
      }
    }
    row.append(avatar, info, actions);
    card.appendChild(row);
    void source.loadProfile?.(userId).then((loaded) => {
      if (!loaded || !row.isConnected) return;
      if (loaded.headshot) {
        const image = document.createElement('img');
        image.src = loaded.headshot;
        image.alt = '';
        avatar.textContent = '';
        avatar.appendChild(image);
      }
      const lines = [
        loaded.languages.length ? `🗣 ${loaded.languages.join(', ')}` : '',
        ...loaded.highlights.slice(0, 3),
      ].filter(Boolean);
      for (const line of lines) {
        const item = document.createElement('span');
        item.textContent = line;
        details.appendChild(item);
      }
    }).catch(() => undefined);
  }
  return card;
}
