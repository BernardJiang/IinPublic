/** @jest-environment jsdom */
/**
 * The map is never a condition (owner, 2026-12-31): people are drawn as soon as part of it is there, and with none
 * of it in time the caller is told, once, to show the list.
 */
import { MAP_START_LIMIT_MS, whenMapStarted, withinStartLimit } from '../../web/ui/map-start';
import { savedMap } from '../../web/ui/maplibre-loader';

type Listener = () => void;
function start() {
  const listeners: Record<string, Listener[]> = {};
  const on = (event: string, listener: Listener) => { (listeners[event] ??= []).push(listener); };
  const begin = jest.fn();
  const fail = jest.fn();
  whenMapStarted({ on, once: on } as never, begin, fail);
  return { begin, fail, happens: (event: string) => { for (const listener of listeners[event] ?? []) listener(); } };
}
const missing = (value: boolean) => jest.spyOn(savedMap, 'missing', 'get').mockReturnValue(value);

describe('starting the map', () => {
  beforeEach(() => { jest.useFakeTimers(); savedMap.tiles = 0; });
  afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

  it('begins once it is loaded', () => {
    const { begin, fail, happens } = start();
    happens('style.load');
    happens('load');
    jest.advanceTimersByTime(MAP_START_LIMIT_MS);
    expect(begin).toHaveBeenCalledTimes(1);
    expect(fail).not.toHaveBeenCalled();
  });

  it('goes on without a missing piece, but not without its style', () => {
    const started = start();
    started.happens('style.load');
    started.happens('error');
    expect(started.fail).not.toHaveBeenCalled();
    savedMap.tiles += 1;
    missing(true);
    started.happens('load');
    expect(started.begin).toHaveBeenCalledTimes(1);

    const without = start();
    without.happens('error');
    without.happens('error');
    expect(without.fail).toHaveBeenCalledTimes(1);
  });

  it('is not a map when every piece of it failed, though MapLibre calls it loaded', () => {
    const { begin, fail, happens } = start();
    happens('style.load');
    missing(true);
    happens('load');
    expect(begin).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledTimes(1);
  });

  it('with a silent service, shows people on what is there, or gives up in time', () => {
    const partly = start();
    partly.happens('style.load');
    savedMap.tiles += 1;
    jest.advanceTimersByTime(MAP_START_LIMIT_MS);
    expect(partly.begin).toHaveBeenCalledTimes(1);
    partly.happens('load');
    expect(partly.begin).toHaveBeenCalledTimes(1);

    const nothing = start();
    jest.advanceTimersByTime(MAP_START_LIMIT_MS - 1);
    expect(nothing.fail).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(nothing.fail).toHaveBeenCalledTimes(1);
  });

  it('says nothing about a map that was left before', () => {
    const { begin, fail, happens } = start();
    happens('remove');
    jest.advanceTimersByTime(MAP_START_LIMIT_MS);
    expect(begin).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
  });

  it('does not wait for the map program for ever either', async () => {
    const never = withinStartLimit(new Promise(() => undefined));
    const gaveUp = expect(never).rejects.toThrow('not available');
    await jest.advanceTimersByTimeAsync(MAP_START_LIMIT_MS);
    await gaveUp;
    await expect(withinStartLimit(Promise.resolve('map'))).resolves.toBe('map');
  });
});
