/** @jest-environment jsdom */
import { showNotification, type ShowNotificationDeps } from '../../web/ui/notification-toast';
import { uiText } from '../../web/ui/ui-translations';

const openConversation = jest.fn();
const deps: ShowNotificationDeps = {
  isSuppressedForE2e: () => false,
  t: (key) => uiText('en', key),
  openConversation,
  navigateToPerson: jest.fn(),
};
const shown = () => Array.from(document.querySelectorAll<HTMLElement>('.notification'));
const under = (selector: string) => { (document as any).elementsFromPoint = () => [document.querySelector(selector)]; };
const box = (selector: string, top: number, bottom: number) => {
  document.querySelector<HTMLElement>(selector)!.getBoundingClientRect = () => ({ top, bottom }) as DOMRect;
};

beforeEach(() => {
  jest.useFakeTimers();
  openConversation.mockClear();
  document.body.innerHTML = `<div id="top-header"></div><div class="bottom-nav"></div>
    <div class="modal-overlay"><div class="modal-header"></div><p id="inside"></p></div>`;
  Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
  box('#top-header', 0, 60); box('.bottom-nav', 730, 800); box('.modal-header', 20, 72);
});
afterEach(() => { jest.useRealTimers(); delete (document as any).elementsFromPoint; });

it('on a main page it stands above the bottom navigation, not on the first row', () => {
  under('.bottom-nav');
  showNotification('Saved', 'success', undefined, deps);
  expect(shown()[0]!.style.bottom).toBe('78px');
  expect(shown()[0]!.style.top).toBe('auto');
});

it('over an open window it stands below that window\'s title', () => {
  under('#inside');
  showNotification('Saved', 'success', undefined, deps);
  expect(shown()[0]!.style.top).toBe('76px');
});

it('several matches at once are one notice that opens the latest', () => {
  for (const [index, title] of ['Ramen', 'Dogs', 'K-pop'].entries()) {
    showNotification(`Match! Leo noticed you on "${title}"`, 'success', { conversationId: `c${index}` }, deps);
  }
  expect(shown().map((item) => item.textContent)).toEqual(['Match! Leo noticed you on "K-pop" (+2)']);
  shown()[0]!.click();
  expect(openConversation).toHaveBeenCalledWith('c2');
  expect(shown()).toHaveLength(0);
});

it('the same notice is not shown twice; of others at most two', () => {
  for (const message of ['a', 'a', 'b', 'c']) showNotification(message, 'info', undefined, deps);
  expect(shown().map((item) => item.textContent)).toEqual(['b', 'c']);
  jest.advanceTimersByTime(3_100);
  expect(shown()).toHaveLength(0);
});

it('when a window opens, an old plain notice leaves and a match moves below the title', async () => {
  under('.bottom-nav');
  showNotification('Created', 'success', undefined, deps);
  showNotification('Match! Leo noticed you on "Ramen"', 'success', { conversationId: 'c' }, deps);
  jest.advanceTimersByTime(500);
  showNotification('Just now', 'info', undefined, deps);
  under('#inside');
  const opened = document.createElement('div');
  opened.className = 'modal-overlay';
  document.body.appendChild(opened);
  await Promise.resolve();
  expect(shown().map((item) => item.textContent)).toEqual(['Match! Leo noticed you on "Ramen"', 'Just now']);
  expect(shown()[0]!.style.top).toBe('76px');
  expect(shown()[0]!.style.bottom).toBe('auto');
});

describe('a tap belongs to what was pressed (TEST-12)', () => {
  const pointer = (type: string, pointerType = 'mouse') =>
    document.body.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerType }));
  const takesTaps = () => shown()[0]!.style.pointerEvents !== 'none';
  afterEach(() => { pointer('pointerup'); jest.runOnlyPendingTimers(); });

  it('a notice takes taps once it stands still', () => {
    showNotification('Saved', 'info', undefined, deps);
    expect(takesTaps()).toBe(false);
    jest.advanceTimersByTime(400);
    expect(takesTaps()).toBe(true);
  });

  it.each([['mouse', 0], ['touch', 400]] as const)('one that came during a press waits for its click (%s)', (kind, wait) => {
    pointer('pointerdown', kind);
    showNotification('Saved', 'info', undefined, deps);
    jest.advanceTimersByTime(1_000);
    expect(takesTaps()).toBe(false);
    pointer('pointerup', kind);
    if (wait) jest.advanceTimersByTime(wait - 1);
    expect(takesTaps()).toBe(false);
    jest.advanceTimersByTime(1);
    expect(takesTaps()).toBe(true);
  });

  it('one that is being pressed does not leave before the click', () => {
    showNotification('A message', 'info', { conversationId: 'c' }, deps);
    jest.advanceTimersByTime(2_900);
    pointer('pointerdown');
    jest.advanceTimersByTime(500);
    expect(shown()).toHaveLength(1);
    pointer('pointerup');
    shown()[0]!.click();
    expect(openConversation).toHaveBeenCalledWith('c');
    jest.advanceTimersByTime(1);
    expect(shown()).toHaveLength(0);
  });
});

it('finds its place again when the window turns', () => {
  under('.bottom-nav');
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
  showNotification('Saved', 'info', undefined, deps);
  expect(shown()[0]!.style.top).toBe('64px');
  Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
  window.dispatchEvent(new Event('resize'));
  jest.advanceTimersByTime(20);
  expect(shown()[0]!.style.bottom).toBe('78px');
  expect(shown()[0]!.style.top).toBe('auto');
});

it('beside an open keyboard, with the bars gone, it leaves the field its room', () => {
  box('#top-header', 0, 0); box('.bottom-nav', 0, 0);
  showNotification('Saved', 'info', undefined, deps);
  expect(shown()[0]!.style.top).toBe('62px');
  document.body.classList.add('keyboard-open');
  window.dispatchEvent(new Event('resize'));
  jest.advanceTimersByTime(20);
  expect(shown()[0]!.style.top).toBe('4px');
  document.body.classList.remove('keyboard-open');
});
