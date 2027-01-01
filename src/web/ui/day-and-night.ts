/**
 * Day turns to night while the app is open. A browser tells the page through `prefers-color-scheme`. Android's WebView
 * keeps the answer it had when its window opened, and a new window would lose the page and what is being typed (UI-48):
 * there the app says it (`MainActivity.tellPageDayOrNight`), and the dark rules of the style sheets follow the app.
 */
const DARK = 'prefers-color-scheme: dark';
const darkRules = new Set<MediaList>();

function rulesOf(sheet: CSSStyleSheet): CSSRule[] {
  try { return Array.from(sheet.cssRules); } catch { return []; } // A sheet from elsewhere may not be read.
}

export function showDayOrNight(night: boolean): void {
  for (const sheet of Array.from(document.styleSheets)) {
    for (const rule of rulesOf(sheet)) {
      const media = (rule as CSSMediaRule).media;
      if (media?.mediaText.includes(DARK)) darkRules.add(media);
    }
  }
  for (const media of darkRules) media.mediaText = night ? 'all' : 'not all';
}

let watching = false;
export function watchDayAndNight(): void {
  if (watching) return;
  watching = true;
  const native = window as Window & { __iinpublicNight?: boolean };
  const follow = (): void => { if (native.__iinpublicNight !== undefined) showDayOrNight(native.__iinpublicNight); };
  window.addEventListener('iinpublic-night-change', follow);
  follow();
}
