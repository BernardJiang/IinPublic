/** Holding a button does something else than tapping it: the tap that ends the hold is dropped. */
export function onLongPress(element: HTMLElement, action: () => void, holdMs = 500): void {
  let timer = 0;
  let held = false;
  const cancel = (): void => window.clearTimeout(timer);
  const run = (): void => {
    cancel();
    if (held) return;
    held = true;
    action();
  };
  element.addEventListener('pointerdown', () => {
    held = false;
    cancel();
    if ((element as HTMLButtonElement).disabled) return;
    timer = window.setTimeout(run, holdMs);
  });
  for (const end of ['pointerup', 'pointerleave', 'pointercancel']) element.addEventListener(end, cancel);
  // Android fires this for a hold, a desktop for the right button.
  element.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (!(element as HTMLButtonElement).disabled) run();
  });
  element.addEventListener('click', (event) => {
    if (!held) return;
    held = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true });
}
