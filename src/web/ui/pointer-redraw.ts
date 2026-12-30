type Press = { redraw: (() => void) | undefined; dispose: () => void };

const presses = new WeakMap<HTMLElement, Press | null>();

/** Keep the DOM under a press until its click has been delivered or the gesture ends. */
export function redrawAfterPointerPress(list: HTMLElement, redraw: () => void): void {
  if (!presses.has(list)) {
    presses.set(list, null);
    list.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.isPrimary === false) return;
      const view = list.ownerDocument.defaultView;
      if (!view) return;
      const previous = presses.get(list);
      previous?.dispose();
      let timer: number | undefined;
      const dispose = (): void => {
        view.clearTimeout(timer);
        view.removeEventListener('pointerup', ended, true);
        view.removeEventListener('click', clicked, true);
        view.removeEventListener('pointercancel', cancelled, true);
        view.removeEventListener('pointermove', moved, true);
        view.removeEventListener('blur', finish);
        list.ownerDocument.removeEventListener('visibilitychange', hidden);
      };
      const press: Press = { redraw: previous?.redraw, dispose };
      presses.set(list, press);
      const finish = (): void => {
        dispose();
        presses.set(list, null);
        if (list.isConnected) press.redraw?.();
      };
      const ended = (up: PointerEvent): void => {
        if (up.pointerId !== event.pointerId) return;
        if (!(up.target instanceof Node) || !list.contains(up.target)) {
          finish();
          return;
        }
        // Some touch browsers deliver the click in a later task after releasing the pointer.
        timer = view.setTimeout(finish, up.pointerType === 'touch' ? 400 : 80);
      };
      const clicked = (click: MouseEvent): void => {
        if (click.detail === 0 || timer === undefined || !(click.target instanceof Node) || !list.contains(click.target)) return;
        view.clearTimeout(timer);
        timer = view.setTimeout(finish, 0);
      };
      const cancelled = (cancel: PointerEvent): void => {
        if (cancel.pointerId === event.pointerId) finish();
      };
      const moved = (move: PointerEvent): void => {
        // A mouse released outside the window can return without a pointerup reaching us.
        if (timer === undefined && move.pointerId === event.pointerId && move.pointerType === 'mouse' && move.buttons === 0) finish();
      };
      const hidden = (): void => {
        if (list.ownerDocument.hidden) finish();
      };
      view.addEventListener('pointerup', ended, true);
      view.addEventListener('click', clicked, true);
      view.addEventListener('pointercancel', cancelled, true);
      view.addEventListener('pointermove', moved, true);
      view.addEventListener('blur', finish);
      list.ownerDocument.addEventListener('visibilitychange', hidden);
    }, { capture: true });
  }
  const press = presses.get(list);
  if (press) press.redraw = redraw;
  else redraw();
}
