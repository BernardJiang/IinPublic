/** @jest-environment jsdom */

import {
  DEFAULT_STATS_PRIVACY_POLICY,
  DEFAULT_STATS_SOURCE_OF_TRUTH,
  type StatsDashboard,
} from '../../shared/talk-stats';
import { renderStatisticsDashboard } from '../../web/ui/statistics-dashboard';
import { uiText, type UiTranslationKey } from '../../web/ui/ui-translations';

function text(key: UiTranslationKey): string {
  return uiText('en', key);
}

function formatText(key: UiTranslationKey, values: Record<string, string | number>): string {
  return Object.entries(values).reduce((out, [name, value]) => out.replace(`{${name}}`, String(value)), text(key));
}

function makeDashboard(): StatsDashboard {
  return {
    generatedAt: '2026-08-24T12:00:00.000Z',
    privacy: DEFAULT_STATS_PRIVACY_POLICY,
    sourceOfTruth: DEFAULT_STATS_SOURCE_OF_TRUTH,
    totals: { talks: 2, responses: 9, matches: 5, ignores: 1, matchRate: 56 },
    byTalkType: [
      { talkType: 'survey', responses: 6, matches: 4, ignores: 1, matchRate: 67 },
    ],
    topTalks: [
      {
        talkId: '<script>unsafe talk</script>',
        talkType: 'survey',
        responses: 6,
        matches: 4,
        ignores: 1,
        matchRate: 67,
        latestResponseAt: Date.UTC(2026, 7, 24),
      },
    ],
    timeSeries: {
      day: Array.from({ length: 15 }, (_, index) => ({
        bucket: `day-${index + 1}`,
        count: index + 1,
      })),
      week: [],
      month: [],
    },
    chatrooms: {
      scope: 'all',
      totalResponses: 9,
      regions: [
        {
          region: '<script>masked region</script>',
          count: 2,
          matchCount: 1,
          responseRate: 22,
          matchRate: 50,
          localCount: 1,
          travellerCount: 1,
          masked: true,
        },
        {
          region: 'Bay <Area>',
          count: 7,
          matchCount: 4,
          responseRate: 78,
          matchRate: 57,
          localCount: 5,
          travellerCount: 2,
          masked: false,
        },
      ],
    },
    peers: {
      viewerId: 'viewer',
      peers: [
        {
          peerId: '<img src=x onerror=alert(1)>',
          responses: 3,
          matches: 2,
          ignores: 1,
          matchRate: 67,
          visibility: 'public-summary',
        },
      ],
    },
    broadcastTags: {
      popularity: [
        { id: '<script>tag</script>', count: 2 },
        { id: 'largest', count: 8 },
      ],
      trends: {
        days: Array.from({ length: 8 }, (_, index) => `trend-${index + 1}`),
        tags: [{ id: 'largest', total: 8, byDay: [0, 1, 0, 1, 1, 1, 2, 2] }],
      },
    },
  };
}

describe('statistics dashboard characterization', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  const render = (container: HTMLElement, onOpenTalk?: (talkId: string) => void): void => renderStatisticsDashboard({
    container,
    dashboard: makeDashboard(),
    text,
    formatText,
    talkTitle: (talkId) => (talkId.startsWith('<script>') ? 'Tennis <partner>' : talkId),
    personName: () => '<b>Ann</b>',
    myAnswerCount: 4,
    tags: [{ label: '<script>tag</script>', likes: 2, passes: 1 }, { label: 'largest', likes: 8, passes: 0 }],
    ...(onOpenTalk && { onOpenTalk }),
  });

  it('renders bounded local aggregates with names, escaped labels, charts and masked places', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    render(container);

    const bodyText = container.textContent?.replace(/\s+/g, ' ') || '';
    expect(bodyText).toMatch(/My Talks answered ?2/);
    expect(bodyText).toMatch(/Answers received ?9/);
    expect(bodyText).toMatch(/Matches ?5 · 56%/);
    expect(bodyText).toMatch(/Talks I answered ?4/);
    expect(bodyText).toContain('Tennis <partner>');
    expect(bodyText).toContain('<b>Ann</b>');
    expect(bodyText).toContain('Hidden (fewer than 3)');
    expect(bodyText).not.toContain('masked region');
    expect(bodyText).toContain('Bay <Area>');
    expect(bodyText).not.toMatch(/\bday-1\b/);
    expect(bodyText).toContain('day-2');
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('td b')).toBeNull();
    expect(container.querySelectorAll('button')).toHaveLength(0);

    // The type in words, not its internal name; each tag once, with its passes when it has any.
    expect(container.querySelector('.talk-type-word.is-survey')?.textContent).toBe('Survey');
    expect(bodyText.match(/largest/g)).toHaveLength(1);
    expect(bodyText).toContain('♡ 2 · ✕ 1');

    const bars = container.querySelectorAll<HTMLElement>('.stats-bar-track i');
    expect(bars[0]?.style.width).toBe('25%');
    expect(bars[1]?.style.width).toBe('100%');
    expect(container.querySelector('.stats-sparkline polyline')?.getAttribute('points')).toBeTruthy();
  });

  it('a Talk row opens that Talk (tap or Enter)', () => {
    const container = document.createElement('div');
    const onOpenTalk = jest.fn();
    render(container, onOpenTalk);
    const row = container.querySelector<HTMLElement>('[data-testid="stats-talk-row"]')!;
    row.click();
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(onOpenTalk).toHaveBeenCalledTimes(2);
    expect(onOpenTalk).toHaveBeenCalledWith('<script>unsafe talk</script>');
  });
});
