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

export function watchSoftKeyboard(): void {
  syncSoftKeyboard();
  window.addEventListener('resize', () => syncSoftKeyboard());
}
