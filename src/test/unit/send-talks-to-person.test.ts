/** @jest-environment jsdom */
const owed = jest.fn((_peer: string, _talk: string) => true);
jest.mock('../../web/services/exchange-state', () => ({ talkOwedToPeer: (peer: string, talk: string) => owed(peer, talk) }));

import { sendMyTalksToPerson, showOffTalksPicker, type SendTalksDeps } from '../../web/ui/send-talks-to-person';
import { onLongPress } from '../../web/ui/long-press';
import { uiText } from '../../web/ui/ui-translations';

const talks = {
  open: { role: 'created', title: 'Open Talk' },
  known: { role: 'created', title: 'Known Talk' },
  off: { role: 'created', title: 'Private Talk', disabled: true },
  offKnown: { role: 'created', title: 'A private one they have', disabled: true },
  past: { role: 'created', title: 'Past', disabled: true, expiresAt: Date.now() - 1 },
  copied: { role: 'copied', title: 'Copied' },
};
const send = jest.fn(async (..._args: unknown[]) => undefined);
const notify = jest.fn();
const deps: SendTalksDeps = {
  getMyTalks: () => talks, registerTalkForPeer: send, showNotification: notify, text: (key) => uiText('en', key), sent: jest.fn(),
};
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  document.body.innerHTML = '<button id="send"></button>';
  jest.clearAllMocks();
  owed.mockImplementation((_peer, talk) => talk !== 'known' && talk !== 'offKnown');
});

it('a tap sends what is new with Broadcast on, and says where the others are', async () => {
  const button = document.getElementById('send') as HTMLButtonElement;
  await sendMyTalksToPerson('ann', 'Ann', deps, button);
  expect(send.mock.calls.map((call) => call[0])).toEqual(['open']);
  expect(notify).toHaveBeenCalledWith('Sent 1 talk. Hold 📤 for your Talks with Broadcast off', 'info');
  expect(button.disabled).toBe(false);
});

it('the list has only Talks with Broadcast off; nothing is sent until one is picked', async () => {
  showOffTalksPicker('ann', 'Ann', deps);
  const rows = Array.from(document.querySelectorAll<HTMLElement>('.send-picker-row'));
  expect(rows.map((row) => row.dataset.talkId)).toEqual(['off', 'offKnown']);
  expect(rows[1]!.querySelector('input')!.disabled).toBe(true);
  const confirm = document.getElementById('confirm-send-picker') as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  rows[0]!.querySelector('input')!.click();
  expect(confirm.disabled).toBe(false);
  confirm.click();
  await settle();
  expect(send.mock.calls.map((call) => call[0])).toEqual(['off']);
  expect(document.getElementById('peer-send-picker-modal')).toBeNull();
});

it('one Talk that fails does not stop the others', async () => {
  send.mockRejectedValueOnce(new Error('no link'));
  owed.mockReturnValue(true);
  await sendMyTalksToPerson('ann', 'Ann', deps, document.getElementById('send') as HTMLButtonElement);
  expect(send).toHaveBeenCalledTimes(2);
  expect(notify).toHaveBeenCalledWith(expect.stringMatching(/^Sent 1 talk/), 'info');
});

it('a hold runs its own action and drops the tap that ends it', () => {
  jest.useFakeTimers();
  try {
    const button = document.getElementById('send') as HTMLButtonElement;
    const held = jest.fn();
    const tapped = jest.fn();
    onLongPress(button, held);
    button.addEventListener('click', tapped);
    button.dispatchEvent(new Event('pointerdown'));
    jest.advanceTimersByTime(600);
    button.dispatchEvent(new Event('pointerup'));
    button.click();
    expect([held.mock.calls.length, tapped.mock.calls.length]).toEqual([1, 0]);

    button.dispatchEvent(new Event('pointerdown'));
    jest.advanceTimersByTime(100);
    button.dispatchEvent(new Event('pointerup'));
    button.click();
    expect([held.mock.calls.length, tapped.mock.calls.length]).toEqual([1, 1]);
  } finally {
    jest.useRealTimers();
  }
});
