import { readNativeHostInfo } from './native-host-info';

/**
 * Prefer the Android IME signal, then the browser's visual viewport. Older WebViews
 * resize the whole window, so keep its unobstructed height for each orientation.
 */
const heights = new Map<number, number>();
let previousWidth = 0;
let wasOpen = false;
let watching = false;

const textInputTypes = new Set(['text', 'search', 'email', 'password', 'tel', 'url', 'number']);

function writing(): boolean {
  const field = document.activeElement;
  if (field instanceof HTMLInputElement) return !field.readOnly && textInputTypes.has(field.type);
  if (field instanceof HTMLTextAreaElement) return !field.readOnly;
  return field instanceof HTMLElement && field.isContentEditable === true;
}

export function syncSoftKeyboard(
  width = window.innerWidth,
  height = window.innerHeight,
  visualHeight = height,
  nativeOpen?: boolean,
): void {
  const focused = writing();
  const visualInset = Math.max(0, height - visualHeight);
  const measuredHeight = heights.get(width);
  // The first rotation may happen with the keyboard already open. Use the previous
  // viewport width as a provisional landscape height until the full viewport is seen.
  const rotatedHeight = focused && wasOpen && width !== previousWidth ? previousWidth : height;
  const fullHeight = Math.max(height, measuredHeight ?? rotatedHeight);
  const open = nativeOpen ?? (focused && (visualInset >= 100 || height < fullHeight * 0.75));
  if (!open || measuredHeight === undefined || height > measuredHeight) {
    heights.set(width, open && nativeOpen === undefined ? fullHeight : Math.max(height, measuredHeight ?? 0));
  }
  previousWidth = width;
  wasOpen = open;
  document.body.classList.toggle('keyboard-open', open);
  document.body.style.setProperty('--keyboard-inset', open && nativeOpen === undefined ? `${visualInset}px` : '0px');
}

/**
 * A press outside the field ends the word the keyboard still has open (a Pinyin keyboard always has one), and Chrome
 * then scrolls back to that field before the finger is lifted: the tap missed what was pressed (BUG-44). The page
 * stays where the finger went down.
 */
function keepPlaceUnderTheFinger(): void {
  let places: Array<[Element, number]> = [];
  document.addEventListener('mousedown', (event) => {
    const field = document.activeElement;
    if (!writing() || !field || field.contains(event.target as Node | null)) return;
    for (let parent = field.parentElement; parent; parent = parent.parentElement) places.push([parent, parent.scrollTop]);
    // The word ends within this same press, or it was not this press that ended it.
    setTimeout(() => { places = []; }, 0);
  }, true);
  document.addEventListener('compositionend', () => {
    for (const [parent, top] of places) if (parent.scrollTop !== top) parent.scrollTop = top;
  }, true);
}

/** WKWebView scrolls the active field back into sight as its native view rotates. */
function keepTalkEditorPlaceOnNativeResize(): void {
  let saved: { form: HTMLElement; field: Element; top: number } | undefined;
  window.addEventListener('iinpublic-width-will-change', () => {
    saved = undefined;
    const field = document.activeElement;
    const form = field?.closest<HTMLElement>('.talk-editor-form');
    if (!wasOpen || !field || !form || !writing()) return;
    const fieldBounds = field.getBoundingClientRect();
    const formBounds = form.getBoundingClientRect();
    if (fieldBounds.bottom <= formBounds.top || fieldBounds.top >= formBounds.bottom) {
      saved = { form, field, top: form.scrollTop };
    }
  });
  window.addEventListener('iinpublic-width-did-change', () => {
    const place = saved;
    saved = undefined;
    if (place && document.activeElement === place.field) place.form.scrollTop = place.top;
  });
}

/** UIKit can resize the WebView before WebKit has laid out the shorter form. */
function revealTalkFieldAfterNativeLayout(field: Element): void {
  const form = field.closest<HTMLElement>('.talk-editor-form');
  if (!form || typeof ResizeObserver === 'undefined') return;
  const scrollTop = form.scrollTop;
  const stop = (): void => {
    observer.disconnect();
    field.removeEventListener('focusout', stop);
  };
  const observer = new ResizeObserver(() => {
    if (document.activeElement !== field || !wasOpen || form.scrollTop !== scrollTop) {
      stop();
      return;
    }
    const formBounds = form.getBoundingClientRect();
    if (formBounds.bottom > window.innerHeight) return;
    stop();
    const fieldBounds = field.getBoundingClientRect();
    const below = fieldBounds.bottom - formBounds.bottom;
    const above = fieldBounds.top - formBounds.top;
    if (below > 0) form.scrollTop += below;
    else if (above < 0) form.scrollTop += above;
  });
  field.addEventListener('focusout', stop);
  observer.observe(form);
}

export function watchSoftKeyboard(): void {
  if (watching) return;
  watching = true;
  const native = window as Window & { __iinpublicImeVisible?: boolean };
  const nativeIos = readNativeHostInfo().platform === 'ios';
  let shown = '';
  // As of the last picture on the screen, so before the change now reported.
  let fieldInSight = true;
  const sight = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver((entries) => {
    for (const entry of entries) if (entry.target === document.activeElement) fieldInSight = entry.isIntersecting;
  });
  const update = (): void => {
    const viewport = window.visualViewport;
    const visualHeight = viewport?.scale === 1 ? viewport.height : window.innerHeight;
    const wasOpenBefore = wasOpen;
    syncSoftKeyboard(window.innerWidth, window.innerHeight, visualHeight, native.__iinpublicImeVisible);
    const now = `${wasOpen} ${window.innerWidth}x${visualHeight}`;
    if (now === shown) return;
    shown = now;
    // The browser brings the field into sight as the keyboard opens, and only then do the bars around it give way.
    // Whoever scrolled on to something else stays there. At once, not in the next frame: a scroll in between was undone.
    const field = document.activeElement;
    if (field && wasOpen && writing() && (!wasOpenBefore || fieldInSight)) {
      field.scrollIntoView?.({ block: 'nearest' });
      if (nativeIos && !wasOpenBefore) revealTalkFieldAfterNativeLayout(field);
    }
  };
  update();
  window.addEventListener('resize', update);
  window.visualViewport?.addEventListener('resize', update);
  window.addEventListener('iinpublic-ime-change', update);
  document.addEventListener('focusin', () => {
    fieldInSight = true;
    sight?.disconnect();
    if (writing()) sight?.observe(document.activeElement!);
    update();
  });
  document.addEventListener('focusout', () => window.setTimeout(update, 0));
  keepPlaceUnderTheFinger();
  keepTalkEditorPlaceOnNativeResize();
}
