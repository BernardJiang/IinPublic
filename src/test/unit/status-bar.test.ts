/** @jest-environment jsdom */

import { countMatchConversations, syncStatusBarMatchCount, updateStatusBar } from '../../web/ui/status-bar';

const tf = (key: string, vars: Record<string, string | number>): string => `${key}(${vars.count})`;

beforeEach(() => {
  document.body.innerHTML = '<span id="status-bar-text"></span>';
});

describe('updateStatusBar', () => {
  it('does nothing when the status bar element is absent', () => {
    document.body.innerHTML = '';
    expect(() => updateStatusBar('Global', 3, undefined, { tf, getTotalMatches: () => 0 })).not.toThrow();
  });

  it('renders the singular user count without repeating the room name', () => {
    updateStatusBar('Global', 1, undefined, { tf, getTotalMatches: () => 0 });
    expect(document.getElementById('status-bar-text')!.textContent).toBe('statusBarUser(1)');
  });

  it('renders the plural user count for any count other than 1', () => {
    updateStatusBar('Global', 5, undefined, { tf, getTotalMatches: () => 0 });
    expect(document.getElementById('status-bar-text')!.textContent).toBe('statusBarUsers(5)');

    updateStatusBar('Global', 0, undefined, { tf, getTotalMatches: () => 0 });
    expect(document.getElementById('status-bar-text')!.textContent).toBe('statusBarUsers(0)');
  });

  it('keeps the match count as data and hover text, not on the line (UI-15)', () => {
    const bar = document.getElementById('status-bar-text')!;
    updateStatusBar('Global', 3, undefined, { tf, getTotalMatches: () => 1 });
    expect(bar.textContent).toBe('statusBarUsers(3)');
    expect(bar.dataset.matchCount).toBe('1');
    expect(bar.title).toBe('statusBarUsers(3) · statusBarMatch(1)');

    updateStatusBar('Global', 3, undefined, { tf, getTotalMatches: () => 0 });
    expect(bar.dataset.matchCount).toBe('0');
    expect(bar.title).toBe('statusBarUsers(3)');
  });

  it('prefers the local count over a passed-in fallback, which counts only when there is no local one', () => {
    const bar = document.getElementById('status-bar-text')!;
    updateStatusBar('Global', 3, 99, { tf, getTotalMatches: () => 2 });
    expect(bar.dataset.matchCount).toBe('2');
    updateStatusBar('Global', 3, 7, { tf, getTotalMatches: () => 0 });
    expect(bar.dataset.matchCount).toBe('7');
  });

  it('shows "Near 3" and keeps the full count behind it', () => {
    updateStatusBar('Nearby', 4, undefined, {
      tf,
      getTotalMatches: () => 0,
      baseText: '3 nearby · 14 online',
      shortText: 'Near 3',
      baseTestId: 'nearby-headcount',
    });
    const bar = document.getElementById('status-bar-text')!;
    expect(bar.textContent).toBe('Near 3');
    expect(bar.dataset.statusBarBase).toBe('3 nearby · 14 online');
    expect(bar.title).toBe('3 nearby · 14 online');
    expect(bar.getAttribute('data-testid')).toBe('nearby-headcount');
  });
});

describe('syncStatusBarMatchCount', () => {
  it('does nothing when the status bar element is absent', () => {
    document.body.innerHTML = '';
    expect(() => syncStatusBarMatchCount({ tf, getTotalMatches: () => 0 })).not.toThrow();
  });

  it('changes the match count and leaves the head count alone', () => {
    updateStatusBar('Global', 3, undefined, { tf, getTotalMatches: () => 0 });
    syncStatusBarMatchCount({ tf, getTotalMatches: () => 2 });
    const bar = document.getElementById('status-bar-text')!;
    expect(bar.textContent).toBe('statusBarUsers(3)');
    expect(bar.dataset.matchCount).toBe('2');
    expect(bar.title).toBe('statusBarUsers(3) · statusBarMatches(2)');
  });
});

describe('countMatchConversations', () => {
  it('counts conversations that came from a Talk match', () => {
    expect(countMatchConversations({
      a: { talkId: 'talk_1', otherUserId: 'u1' },
      b: { talkId: 'talk_2', otherUserId: 'u2' },
    })).toBe(2);
  });

  it('does not count a DM opened by tapping a person, a support channel, or a record without a Talk', () => {
    expect(countMatchConversations({
      direct: { talkId: 'direct', otherUserId: 'u1' },
      support: { talkId: 'talk_x', supportChannel: true },
      bare: { otherUserId: 'u3' },
      junk: null,
    })).toBe(0);
  });
});
