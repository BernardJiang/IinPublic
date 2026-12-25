/** @jest-environment jsdom */
import { adaptiveRedraw } from '../../web/ui/adaptive-redraw';

describe('adaptiveRedraw (Talks list redraws, 2026-11-21)', () => {
  afterEach(() => jest.useRealTimers());

  it('draws at once after a quiet spell; a burst shares one trailing redraw', () => {
    jest.useFakeTimers();
    let clock = 1_000;
    const draw = jest.fn();
    const redraw = adaptiveRedraw(draw, 250, () => clock);
    redraw();
    expect(draw).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 10; i++) { clock += 10; redraw(); }
    expect(draw).toHaveBeenCalledTimes(1);
    clock += 250;
    jest.advanceTimersByTime(250);
    expect(draw).toHaveBeenCalledTimes(2);
    clock += 1_000;
    redraw();
    expect(draw).toHaveBeenCalledTimes(3);
  });

  it('waits three times as long as a slow redraw took', () => {
    jest.useFakeTimers();
    let clock = 0;
    const draw = jest.fn(() => { clock += 200; }); // a 200 ms redraw
    const redraw = adaptiveRedraw(draw, 250, () => clock);
    redraw();
    clock += 300;
    redraw();
    expect(draw).toHaveBeenCalledTimes(1); // 500 ms since it started < 600 ms
    clock += 100;
    jest.advanceTimersByTime(100);
    expect(draw).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });
});

describe('adaptiveRedraw on a tab that is not open', () => {
  it('rests longer after a slow redraw, and draws at once when the user opens the tab', () => {
    jest.useFakeTimers({ now: Date.now() + 30_000 }); // well after any earlier tap
    let clock = 100_000;
    let seen = false;
    const draw = jest.fn(() => { clock += 500; });
    const redraw = adaptiveRedraw(draw, 250, () => clock, () => false, () => seen);
    redraw();
    clock += 3_000;
    redraw();
    expect(draw).toHaveBeenCalledTimes(1); // a list on the open tab would be drawn again after 1.5 s
    seen = true;
    document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    redraw();
    expect(draw).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });
});

describe('adaptiveRedraw on a tab opened without a tap', () => {
  it('does not sit out the long rest once the list is seen', () => {
    jest.useFakeTimers({ now: Date.now() + 90_000 });
    let clock = 100_000;
    let seen = false;
    const draw = jest.fn(() => { clock += 500; });
    const redraw = adaptiveRedraw(draw, 250, () => clock, () => false, () => seen);
    redraw();
    redraw(); // waits 6 s from the start of the first
    seen = true;
    redraw(); // now 1.5 s
    clock += 1_000;
    jest.advanceTimersByTime(1_000);
    expect(draw).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });
});

describe('adaptiveRedraw and the user', () => {
  it('draws at once right after a tap, even inside the gap', () => {
    let clock = 0;
    const draw = jest.fn();
    const redraw = adaptiveRedraw(draw, 250, () => clock);
    redraw();
    clock += 10;
    document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    redraw();
    expect(draw).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });
});

describe('adaptiveRedraw while a decision is not shown yet', () => {
  it('draws at once while `urgent` says the screen is stale', () => {
    jest.useFakeTimers({ now: Date.now() + 60_000 }); // well after any earlier tap
    let clock = 100_000;
    let stale = false;
    const draw = jest.fn();
    const redraw = adaptiveRedraw(draw, 250, () => clock, () => stale);
    redraw();
    clock += 10;
    redraw();
    expect(draw).toHaveBeenCalledTimes(1);
    stale = true;
    clock += 10;
    redraw();
    expect(draw).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });
});
