/** @jest-environment jsdom */
import { installGpsFollow } from '../../web/app/gps-follow';

const page = window as unknown as { __iinpublicNativePaused?: boolean };

describe('following my GPS stops when nobody looks at the app', () => {
  let stop: () => void;
  let looks: number;

  beforeEach(() => {
    jest.useFakeTimers();
    looks = 0;
    page.__iinpublicNativePaused = false;
    stop = installGpsFollow(() => { looks += 1; }, 30_000);
  });
  afterEach(() => {
    stop();
    delete page.__iinpublicNativePaused;
    jest.useRealTimers();
  });

  it('looks every 30 s while the app is open', () => {
    jest.advanceTimersByTime(90_000);
    expect(looks).toBe(3);
  });

  it('does not look with the screen off, although Android still calls the page visible (BUG-24)', () => {
    page.__iinpublicNativePaused = true; // MainActivity.onPause
    expect(document.visibilityState).toBe('visible');
    jest.advanceTimersByTime(2 * 60 * 60_000);
    expect(looks).toBe(0);
  });

  it('looks at once when the app is opened again', () => {
    page.__iinpublicNativePaused = true;
    window.dispatchEvent(new Event('iinpublic-native-pause'));
    jest.advanceTimersByTime(60_000);
    page.__iinpublicNativePaused = false; // MainActivity.onResume
    window.dispatchEvent(new Event('iinpublic-native-resume'));
    expect(looks).toBe(1);
  });
});
