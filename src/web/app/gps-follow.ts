import { LOCATION_FOLLOW_MS } from '../../shared/location-follow';
import { isPageHidden } from '../services/throttle-while-hidden';

/**
 * The timer behind "follow my GPS while the app is open", and a look at once when the app is opened again.
 * Android calls the page visible also with the screen off, so the app's own pause flag counts too: without it the
 * page went on looking once a minute in the owner's pocket (BUG-24, hike of 2026-12-27).
 */
export function installGpsFollow(look: () => void, everyMs: number = LOCATION_FOLLOW_MS): () => void {
  const lookIfSeen = (): void => { if (!isPageHidden()) look(); };
  const timer = setInterval(lookIfSeen, everyMs);
  document.addEventListener('visibilitychange', lookIfSeen);
  window.addEventListener('iinpublic-native-resume', lookIfSeen);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', lookIfSeen);
    window.removeEventListener('iinpublic-native-resume', lookIfSeen);
  };
}
