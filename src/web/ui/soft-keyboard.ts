/**
 * Whether the phone's on-screen keyboard is open: the window lost a good part of its height while a
 * text field has the focus. The bottom tabs then make room (main.css `body.keyboard-open`).
 */
let tallest = 0;
let widthThen = 0;

const writing = (): boolean =>
  !!document.activeElement?.matches('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="date"]), [contenteditable="true"]');

export function syncSoftKeyboard(width = window.innerWidth, height = window.innerHeight): void {
  if (width !== widthThen) {
    widthThen = width;
    tallest = height;
  }
  tallest = Math.max(tallest, height);
  document.body.classList.toggle('keyboard-open', writing() && height < tallest * 0.75);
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

export function watchSoftKeyboard(): void {
  syncSoftKeyboard();
  window.addEventListener('resize', () => syncSoftKeyboard());
  keepPlaceUnderTheFinger();
}
