/** @jest-environment jsdom */
import { pauseMapWhileHidden } from '../../web/ui/map-frame-control';

describe('pauseMapWhileHidden', () => {
  const original = (globalThis as any).ResizeObserver;
  let resized: () => void = () => undefined;
  const disconnect = jest.fn();
  beforeEach(() => {
    (globalThis as any).ResizeObserver = class {
      constructor(callback: () => void) { resized = callback; }
      observe(): void { /* the test calls resized() */ }
      disconnect = disconnect;
    };
  });
  afterEach(() => { (globalThis as any).ResizeObserver = original; document.body.innerHTML = ''; });

  function setup() {
    const container = document.createElement('div');
    document.body.appendChild(container);
    let shown = true;
    container.getClientRects = () => (shown ? [{}] : []) as unknown as DOMRectList;
    const drawn: number[] = [];
    const map = { _render(time: number) { drawn.push(time); return this; }, triggerRepaint: jest.fn() };
    const hidden = jest.fn();
    const stop = pauseMapWhileHidden(map, container, hidden);
    return { map, drawn, stop, hidden, show: (value: boolean) => { shown = value; resized(); } };
  }

  it('draws while shown, skips frames while hidden and asks for one frame when shown again', () => {
    const { map, drawn, show, stop, hidden } = setup();
    map._render(1);
    show(false);
    expect(hidden).toHaveBeenCalledTimes(1);
    map._render(2);
    map._render(3);
    expect(drawn).toEqual([1]);
    expect(map.triggerRepaint).not.toHaveBeenCalled();
    show(true);
    expect(map.triggerRepaint).toHaveBeenCalledTimes(1);
    map._render(4);
    expect(drawn).toEqual([1, 4]);
    resized();
    expect(map.triggerRepaint).toHaveBeenCalledTimes(1);
    stop();
    expect(disconnect).toHaveBeenCalled();
  });

  it('the installed MapLibre still draws through _render', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const source = require('fs').readFileSync(require.resolve('maplibre-gl/package.json').replace('package.json', 'src/ui/map.ts'), 'utf8');
    expect(source).toMatch(/this\._render\(paintStartTimeStamp\)/);
  });
});
