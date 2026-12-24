/** @jest-environment jsdom */
/** The AppBar's links line (owner, 2026-11-16): a tab's numbers open another tab at the same scope. */
import { clearContactsFocus, clearTalksFocus, getTalksFocus, openContactsTopic, openTalksFocus } from '../../web/ui/graph-focus';
import { renderStatusLinks, statusLinksHtml } from '../../web/ui/status-links';
import { FACT_SHOWN_MS, stopStatusFacts } from '../../web/ui/status-facts-line';
import type { StatusFact } from '../../core/status-facts';
import { uiText } from '../../web/ui/ui-translations';

const deps = { escapeHtml: (value: string) => value, text: (key: Parameters<typeof uiText>[1]) => uiText('en', key) };
const exchange = (peerId: string, talkId: string, roomId: string) =>
  ({ [`${peerId}::${talkId}`]: { peerId, peerName: peerId, talkId, type: 'tag', outcome: 'match', direction: 'sent', date: '2026-11-16T10:00:00.000Z', roomId, roomName: 'Nearby' } });

beforeEach(() => {
  document.body.innerHTML = `
    <button class="nav-btn" data-view="contacts"></button><button class="nav-btn" data-view="talks"></button>
    <button class="nav-btn" data-view="me"></button><button class="nav-btn" data-view="chatrooms"></button>
    <input id="contacts-filter-topic"><div id="status-bar-links" hidden></div>`;
  localStorage.clear();
  localStorage.setItem('localTalkExchanges', JSON.stringify({
    ...exchange('ann', 'tag-pizza', 'nearby-v3'),
    ...exchange('ben', 'tag-pizza', 'nearby-v3'),
    ...exchange('ben', 'tag-jazz', 'nearby-v3'),
  }));
});

afterEach(() => {
  clearContactsFocus();
  clearTalksFocus();
});

const place = 'place_32.7_-117.1_aaaaaaaaaaaa';
const line = (): HTMLElement => document.getElementById('status-bar-links')!;
const narrowContacts = (peerIds: string[]): void =>
  openContactsTopic('Pizza', { label: 'Pizza', talkIds: ['tag-pizza'], isTag: false, peerIds });

describe('status links', () => {
  it('Chatrooms in a Place: met here, Talks here; Nearby itself has none', () => {
    localStorage.setItem('localTalkExchanges', JSON.stringify(exchange('ann', 'tag-pizza', place)));
    const html = statusLinksHtml('chatrooms', { ...deps, currentChatroom: place });
    expect(html).toContain('1 met here');
    expect(html).toContain('1 Talks here');
    expect(html).not.toMatch(/👥|💬/u);
    expect(statusLinksHtml('chatrooms', { ...deps, currentChatroom: 'nearby-v3' })).toBe('');
  });

  it('a page that is not narrowed has no totals: the bottom bar opens the same', () => {
    for (const view of ['contacts', 'talks', 'me', 'settings']) expect(statusLinksHtml(view, deps)).toBe('');
  });

  it('Contacts narrowed to people: who of them is near, and their Talks', () => {
    narrowContacts(['ann', 'ben']);
    renderStatusLinks('contacts', { ...deps, nearIds: new Set(['ben', 'eve']) });
    expect(line().textContent).toBe('1 near you · 2 Talks');
    line().querySelector<HTMLElement>('[data-testid="status-link-talks"]')!.click();
    expect(getTalksFocus()?.talkIds.sort()).toEqual(['tag-jazz', 'tag-pizza']);
  });

  it('Talks narrowed: the people these Talks reached, and a tap opens Contacts at them', () => {
    openTalksFocus({ label: 'Pizza', talkIds: ['tag-pizza'] });
    renderStatusLinks('talks', deps);
    const people = line().querySelector<HTMLElement>('[data-testid="status-link-people"]')!;
    expect(people.textContent).toBe('2 people');
    expect(people.dataset.peerIds!.split(' ').sort()).toEqual(['ann', 'ben']);
  });

  it('one person, one Talk: no plural', () => {
    localStorage.setItem('localTalkExchanges', JSON.stringify(exchange('ann', 'tag-pizza', 'nearby-v3')));
    openTalksFocus({ label: 'Pizza', talkIds: ['tag-pizza'] });
    expect(statusLinksHtml('talks', deps)).toContain('1 person');
    narrowContacts(['ann']);
    expect(statusLinksHtml('contacts', deps)).toMatch(/1 Talk</);
  });

  it('nothing to link and nothing to tell: the line is hidden', () => {
    renderStatusLinks('me', deps);
    expect(line().hidden).toBe(true);
  });
});

describe('status facts', () => {
  const facts: StatusFact[] = [
    { id: 'new-answers', count: 5, talkIds: ['tag-pizza'] },
    { id: 'waiting', count: 2 },
    { id: 'most-alike', count: 4, person: { id: 'leo', name: 'Leo <b>' } },
  ];
  const withFacts = { ...deps, facts: () => facts };
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => { stopStatusFacts(line()); jest.useRealTimers(); });

  it('shows one at a time, changing every 8 seconds', () => {
    renderStatusLinks('chatrooms', withFacts);
    expect(line().textContent).toBe('5 new answers since yesterday');
    jest.advanceTimersByTime(FACT_SHOWN_MS);
    expect(line().textContent).toBe('2 Talks wait for you');
    // A redraw of the page does not start over.
    renderStatusLinks('chatrooms', withFacts);
    expect(line().textContent).toBe('2 Talks wait for you');
    jest.advanceTimersByTime(FACT_SHOWN_MS);
    expect(line().textContent).toBe('Leo <b> likes 4 of your tags');
    jest.advanceTimersByTime(FACT_SHOWN_MS);
    expect(line().textContent).toBe('5 new answers since yesterday');
  });

  it('stands still after a touch and while the screen reader or keyboard is on it', () => {
    renderStatusLinks('chatrooms', withFacts);
    jest.advanceTimersByTime(FACT_SHOWN_MS - 1000);
    line().dispatchEvent(new Event('pointerdown', { bubbles: true }));
    jest.advanceTimersByTime(FACT_SHOWN_MS - 1000);
    expect(line().textContent).toContain('new answers');
    line().querySelector<HTMLElement>('.status-fact')!.focus();
    jest.advanceTimersByTime(FACT_SHOWN_MS * 4);
    expect(line().textContent).toContain('new answers');
  });

  it('a tap opens exactly what it says', () => {
    renderStatusLinks('chatrooms', withFacts);
    line().querySelector<HTMLElement>('.status-fact')!.click();
    expect(getTalksFocus()?.talkIds).toEqual(['tag-pizza']);
  });

  it('Talks does not say what it shows itself; a narrowed page shows its links instead', () => {
    renderStatusLinks('talks', { ...deps, facts: () => [facts[1]!] });
    expect(line().hidden).toBe(true);
    openTalksFocus({ label: 'Pizza', talkIds: ['tag-pizza'] });
    renderStatusLinks('talks', withFacts);
    expect(line().textContent).toBe('2 people');
    jest.advanceTimersByTime(FACT_SHOWN_MS * 3);
    expect(line().textContent).toBe('2 people');
  });
});
