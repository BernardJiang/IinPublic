/** @jest-environment jsdom */

import { displayContextualStatistics, displayStatisticsDashboard, showStatisticsDialog, type LocalStatisticsDeps } from '../../web/ui/local-statistics';

function setExchanges(entries: Array<{
  peerId: string;
  talkId: string;
  title?: string;
  talkType?: string;
  outcome: 'match' | 'mismatch' | 'ignore';
  direction?: 'sent' | 'received';
  date?: string;
}>): void {
  const exchanges: Record<string, unknown> = {};
  for (const e of entries) {
    exchanges[`${e.peerId}::${e.talkId}`] = {
      peerId: e.peerId,
      peerName: 'Peer',
      talkId: e.talkId,
      title: e.title ?? 'Talk',
      talkType: e.talkType ?? 'tag',
      outcome: e.outcome,
      direction: e.direction ?? 'sent',
      date: e.date ?? new Date().toISOString(),
    };
  }
  localStorage.setItem('localTalkExchanges', JSON.stringify(exchanges));
}

function deps(overrides: Partial<LocalStatisticsDeps> = {}): LocalStatisticsDeps {
  return {
    apiBase: '',
    currentUserId: 'me',
    t: (key) => key,
    tf: (key, values) => `${key}(${JSON.stringify(values)})`,
    ...overrides,
  };
}

const originalFetch = global.fetch;

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe('displayContextualStatistics', () => {
  it('does nothing when the target element does not exist', () => {
    expect(() => displayContextualStatistics('missing-el', '', deps())).not.toThrow();
  });

  it('renders a zeroed summary when there are no exchanges', () => {
    document.body.innerHTML = '<div id="stats"></div>';
    displayContextualStatistics('stats', 'Prefix: ', deps());
    const text = document.getElementById('stats')!.textContent!;
    expect(text).toContain('Prefix: ');
    expect(text).toContain('"responses":0');
    expect(text).toContain('"matches":0');
  });

  it('reflects sent-match exchanges in the summary counts', () => {
    setExchanges([
      { peerId: 'p1', talkId: 't1', outcome: 'match' },
      { peerId: 'p2', talkId: 't2', outcome: 'mismatch' },
    ]);
    document.body.innerHTML = '<div id="stats"></div>';
    displayContextualStatistics('stats', '', deps());
    const text = document.getElementById('stats')!.textContent!;
    expect(text).toContain('"responses":2');
    expect(text).toContain('"matches":1');
  });

  it('falls back to the empty-state text when building the dashboard throws', () => {
    localStorage.setItem('localTalkExchanges', '{not valid json, but readLocalTalkExchanges swallows this');
    // Force a throw further down by making currentUserId access safe but tf throw instead.
    document.body.innerHTML = '<div id="stats"></div>';
    const throwingDeps = deps({
      tf: () => {
        throw new Error('boom');
      },
    });
    displayContextualStatistics('stats', 'X: ', throwingDeps);
    expect(document.getElementById('stats')!.textContent).toBe('X: contextualStatsEmpty');
  });
});

describe('displayStatisticsDashboard', () => {
  it('does nothing when the statistics-content container is absent', () => {
    expect(() => displayStatisticsDashboard(deps())).not.toThrow();
  });

  it('counts only on this device: no hub call even with an apiBase', () => {
    setExchanges([{ peerId: 'p1', talkId: 't1', outcome: 'match' }]);
    document.body.innerHTML = '<div id="statistics-content"></div>';
    global.fetch = jest.fn();
    displayStatisticsDashboard(deps({ apiBase: 'http://api.test' }));
    expect(global.fetch).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="stats-dashboard"]')).not.toBeNull();
  });

  it('names Talks and people instead of showing their ids, and a Talk row opens its results', () => {
    setExchanges([
      { peerId: 'peer-abcdef-123456', talkId: 'talk-id-1', title: 'Exchange title', outcome: 'match' },
      { peerId: 'p2', talkId: 'other-talk', title: 'Their Talk', outcome: 'match', direction: 'received' },
    ]);
    document.body.innerHTML = '<div id="statistics-content"></div>';
    const opened: string[] = [];
    displayStatisticsDashboard(deps({
      myTalks: () => ({ 'talk-id-1': { title: 'Tennis partner' } }),
      openTalkResults: (talkId) => opened.push(talkId),
    }));
    const html = document.getElementById('statistics-content')!.innerHTML;
    expect(html).toContain('Tennis partner');
    expect(html).toContain('Peer');
    expect(html).not.toContain('talk-id-1</td>');
    expect(html).not.toContain('peer-abcdef-123456</td>');
    // My answer to someone else's Talk is not a row of my Talks, but is counted.
    expect(document.querySelectorAll('[data-testid="stats-talk-row"]')).toHaveLength(1);
    (document.querySelector('[data-testid="stats-talk-row"]') as HTMLElement).click();
    expect(opened).toEqual(['talk-id-1']);
  });

  it('has no buttons inside the view', () => {
    setExchanges([{ peerId: 'p1', talkId: 't1', outcome: 'match' }]);
    document.body.innerHTML = '<div id="statistics-content"></div>';
    displayStatisticsDashboard(deps());
    expect(document.querySelectorAll('#statistics-content button')).toHaveLength(0);
  });
});

describe('showStatisticsDialog', () => {
  it('opens one dialog whose Close removes it; a Talk row closes it and opens the results', () => {
    setExchanges([{ peerId: 'p1', talkId: 't1', outcome: 'match' }]);
    const opened: string[] = [];
    showStatisticsDialog(deps({ openTalkResults: (talkId) => opened.push(talkId) }));
    showStatisticsDialog(deps({ openTalkResults: (talkId) => opened.push(talkId) }));
    expect(document.querySelectorAll('#statistics-dialog')).toHaveLength(1);
    (document.querySelector('[data-testid="stats-talk-row"]') as HTMLElement).click();
    expect(opened).toEqual(['t1']);
    expect(document.getElementById('statistics-dialog')).toBeNull();
    showStatisticsDialog(deps());
    (document.querySelector('[data-testid="statistics-close-btn"]') as HTMLElement).click();
    expect(document.getElementById('statistics-dialog')).toBeNull();
  });
});
