/** @jest-environment jsdom */

import { DailyTrackMapLayer, summarizeTrackDay } from '../../web/ui/daily-track-map-layer';

describe('daily track map layer', () => {
  it('estimates connected movement while leaving stationary jitter, blurred fixes and missing time out of distance', () => {
    const minute = 60_000;
    const sample = (time: number, latitude: number, accuracy = 12, precise = true) =>
      ({ eventId: String(time), when: time * minute, latitude, longitude: 10, accuracy, precise });
    const points = [
      sample(0, 1), sample(1, 1.001), sample(2, 1.00105), // walking, then stationary within the error circles
      sample(9, 1.002), // seven-minute break
      sample(10, 1.0022, 1_000, false), sample(11, 1.0024),
      sample(12, 1.0034), sample(13, 1.004, 80), sample(14, 1.005),
    ];
    const summary = summarizeTrackDay(points);
    expect(summary.durationMs).toBe(3 * minute);
    expect(summary.distanceMeters).toBe(222);
    expect(summary.gaps).toBe(2);
  });

  it.each(['erase', 'hide'])('never caches or draws a late precise read after %s', async (mode) => {
    const setData = jest.fn();
    const map = { getSource: () => ({ setData }) } as unknown as import('maplibre-gl').Map;
    const container = document.createElement('div');
    const layer = new DailyTrackMapLayer(map, container);
    const fix = { eventId: 'one', when: 1, latitude: 32.7157, longitude: -117.1611, precise: true };
    const stale = { points: [fix], complete: true };
    let finish!: (value: typeof stale) => void;
    const load = jest.fn().mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValue({ points: [{ ...fix, latitude: 32.7, precise: false }], complete: true });
    const source = { load, approximateText: 'Approximate only' };
    const pending = layer.sync(source, true);
    if (mode === 'erase') layer.invalidate();
    else await layer.sync(undefined, true);
    finish(stale);
    await pending;
    expect(container.dataset.trackPointCount).toBe('0');
    await layer.sync(source, true);
    expect(load).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('Approximate only');
    expect(JSON.stringify(setData.mock.calls)).not.toContain('32.7157');
  });

  it('visibly labels a bounded partial result', async () => {
    const setData = jest.fn();
    const map = {
      addSource: jest.fn(),
      addLayer: jest.fn(),
      getSource: jest.fn(() => ({ setData })),
    } as unknown as import('maplibre-gl').Map;
    const container = document.createElement('div');
    const layer = new DailyTrackMapLayer(map, container);
    const load = jest.fn(async () => ({
      complete: false,
      points: [
        { eventId: 'one', when: 1, latitude: 1, longitude: 2, precise: true },
        { eventId: 'two', when: 2, latitude: 3, longitude: 4, precise: true },
      ],
    }));
    layer.install();
    await layer.sync({
      partialText: 'Latest points only',
      dateLabel: 'Track date',
      load,
    }, true);
    expect(setData).toHaveBeenCalled();
    expect(container.dataset.trackCoverage).toBe('partial');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('Latest points only');
    const date = container.querySelector<HTMLInputElement>('.chatroom-map-track-date')!;
    expect(date.getAttribute('aria-label')).toBe('Track date');
    date.value = '2026-12-10';
    date.dispatchEvent(new Event('change'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(load).toHaveBeenLastCalledWith(
      new Date(2026, 11, 10).getTime(),
      new Date(2026, 11, 11).getTime(),
    );
    // Local midnights can be 23 or 25 hours apart (America/Los_Angeles).
    for (const [value, month, day] of [['2026-03-08', 2, 8], ['2026-11-01', 10, 1]] as const) {
      date.value = value;
      date.dispatchEvent(new Event('change'));
      expect(load).toHaveBeenLastCalledWith(
        new Date(2026, month, day).getTime(),
        new Date(2026, month, day + 1).getTime(),
      );
    }
  });
});
