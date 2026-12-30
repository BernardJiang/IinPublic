/** @jest-environment jsdom */

import { askForClosedLocation } from '../../web/ui/background-location-dialog';
import { uiText } from '../../web/ui/ui-translations';

// Google Play: say what a closed app collects before collecting it, and only after a clear yes (owner, 2026-12-27).
describe('the explanation before a closed app follows the phone', () => {
  const request = jest.fn();
  const on = { agreed: jest.fn(), granted: jest.fn() };
  const show = (backgroundLocation: boolean, language: 'en' | 'zh' = 'en'): HTMLElement => {
    (window as any).IinPublicNearby = { permissionStatus: () => JSON.stringify({ location: true, backgroundLocation }), requestBackgroundLocation: request };
    askForClosedLocation((key) => uiText(language, key), on);
    return document.getElementById('background-location-overlay')!;
  };
  beforeEach(() => { document.body.innerHTML = ''; jest.clearAllMocks(); });
  afterEach(() => { delete (window as any).IinPublicNearby; });

  it('uses the words Google asks for and a clear button', () => {
    const text = show(false).textContent!;
    expect(text).toMatch(/collects location data .* even when the app is closed or not in use/);
    expect(text).toContain('stays on this device unless you send it to someone yourself');
    expect(text).toContain('Allow all the time”');
    expect(document.getElementById('background-location-agree')!.textContent).toBe('Agree');
  });

  it('says the same in Chinese', () => {
    const text = show(false, 'zh').textContent!;
    expect(text).toContain('即使应用已关闭或未在使用');
    expect(text).toContain('除非你自己发给别人');
    expect(document.getElementById('background-location-agree')!.textContent).toBe('同意');
  });

  it('"Agree" switches it on, then Android asks, and its yes is passed on once', () => {
    show(false);
    document.getElementById('background-location-agree')!.click();
    expect(on.agreed).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(on.agreed.mock.invocationCallOrder[0]!).toBeLessThan(request.mock.invocationCallOrder[0]!);
    expect(on.granted).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('iinpublic-background-location-granted'));
    window.dispatchEvent(new Event('iinpublic-background-location-granted'));
    expect(on.granted).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['"Not now"', () => document.getElementById('background-location-later')!.click()],
    ['Escape', () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
  ])('%s switches nothing on and asks for nothing', (_name, leave) => {
    show(false);
    leave();
    expect(document.getElementById('background-location-overlay')).toBeNull();
    expect(on.agreed).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('where Android already allows it, it still asks for the yes but announces no next screen', () => {
    expect(show(true).textContent).not.toContain('On the next screen');
    document.getElementById('background-location-agree')!.click();
    expect(on.agreed).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
  });
});
