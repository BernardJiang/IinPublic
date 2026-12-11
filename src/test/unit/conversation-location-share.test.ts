/** @jest-environment jsdom */
import { currentLocationForShare, shareConversationLocation } from '../../web/ui/conversation-location-share';
import { uiText } from '../../web/ui/ui-translations';

function harness(overrides: Partial<Parameters<typeof shareConversationLocation>[0]> = {}) {
  const deps: Parameters<typeof shareConversationLocation>[0] = {
    peerName: 'Alex', current: () => true,
    getPosition: async () => ({ latitude: 37.1234567, longitude: -122.9876543, accuracy: 8.1 }),
    format: (key, values) => Object.entries(values).reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), uiText('en', key)),
    text: (key) => uiText('en', key),
    confirm: jest.fn(() => true), send: jest.fn(), notify: jest.fn(), ...overrides,
  };
  return deps;
}

it('reviews a single location and named recipient before sending', async () => {
  const deps = harness();
  await shareConversationLocation(deps);
  expect(deps.confirm).toHaveBeenCalledWith(expect.stringContaining('Send this one-time location to Alex?'));
  expect(deps.confirm).toHaveBeenCalledWith(expect.stringContaining('37.123457, -122.987654 (estimated accuracy: 9 m)'));
  expect(deps.send).toHaveBeenCalledWith('Shared location: 37.123457, -122.987654 (estimated accuracy: 9 m)');
  expect(deps.send).toHaveBeenCalledTimes(1);
});

it('does not send when the person cancels, the location fails, or the conversation changes', async () => {
  const cancelled = harness({ confirm: jest.fn(() => false) });
  await shareConversationLocation(cancelled);
  expect(cancelled.send).not.toHaveBeenCalled();
  const failed = harness({ getPosition: async () => { throw new Error('denied'); } });
  await shareConversationLocation(failed);
  expect(failed.send).not.toHaveBeenCalled();
  expect(failed.notify).toHaveBeenCalledTimes(1);
  const switched = harness({ current: jest.fn().mockReturnValueOnce(true).mockReturnValue(false) });
  await shareConversationLocation(switched);
  expect(switched.send).not.toHaveBeenCalled();
  expect(switched.notify).toHaveBeenCalledTimes(1);
});

it('rejects invalid coordinates before asking for confirmation', async () => {
  const deps = harness({ getPosition: async () => ({ latitude: 91, longitude: 0, accuracy: 1 }) });
  await shareConversationLocation(deps);
  expect(deps.confirm).not.toHaveBeenCalled();
  expect(deps.send).not.toHaveBeenCalled();
  expect(deps.notify).toHaveBeenCalledTimes(1);
});

it('requests a fresh high-accuracy fix and propagates a denied permission', async () => {
  const denied = { code: 1, message: 'Permission denied' };
  const getCurrentPosition = jest.fn((_success: PositionCallback, error: PositionErrorCallback) => error(denied as GeolocationPositionError));
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } });
  try {
    await expect(currentLocationForShare()).rejects.toEqual(denied);
    expect(getCurrentPosition).toHaveBeenCalledWith(expect.any(Function), expect.any(Function), {
      enableHighAccuracy: true, maximumAge: 0, timeout: 15_000,
    });
    const deps = harness({ getPosition: currentLocationForShare });
    await shareConversationLocation(deps);
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(deps.send).not.toHaveBeenCalled();
    expect(deps.notify).toHaveBeenCalledTimes(1);
  } finally {
    Reflect.deleteProperty(navigator, 'geolocation');
  }
});

it('does not reveal a delayed fix after the conversation has changed', async () => {
  let resolvePosition!: (point: { latitude: number; longitude: number; accuracy: number }) => void;
  let active = true;
  const deps = harness({
    current: () => active,
    getPosition: () => new Promise((resolve) => { resolvePosition = resolve; }),
  });
  const share = shareConversationLocation(deps);
  active = false;
  resolvePosition({ latitude: 1, longitude: 2, accuracy: 3 });
  await share;
  expect(deps.confirm).not.toHaveBeenCalled();
  expect(deps.send).not.toHaveBeenCalled();
});
