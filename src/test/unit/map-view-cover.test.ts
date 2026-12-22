/** @jest-environment jsdom */
const store = new Map<string, string>();
let loaded = true;
jest.mock('../../web/services/core-storage', () => ({
  appDataLoaded: () => loaded,
  appStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } },
}));
import { CONFIG } from '../../shared/config';
import { keepMapView, MAP_VIEW_KEY, readSavedMapView, removeMapCover, showMapCover, untilQuiet, worldPicturePlacement } from '../../web/ui/map-view-cover';

const PICTURE = 'data:image/jpeg;base64,AAAA';
const view = (over = {}) => JSON.stringify({ v: 1, style: CONFIG.CHATROOM_MAP_STYLE_URL, center: [-117.16, 32.7], zoom: 12, width: 400, height: 600, picture: PICTURE, ...over });

function box(width = 400, height = 600): HTMLElement {
  const container = document.createElement('div');
  container.getBoundingClientRect = () => ({ width, height }) as DOMRect;
  container.getClientRects = () => [{}] as unknown as DOMRectList;
  document.body.appendChild(container);
  return container;
}
const coverIn = (container: HTMLElement) => container.querySelector<HTMLElement>('.chatroom-map-cover');

beforeEach(() => { store.clear(); loaded = true; document.body.innerHTML = ''; });

describe('the picture shown while the map starts', () => {
  it('a new user sees the world, a returning one the last view', () => {
    const fresh = box();
    showMapCover(fresh);
    expect(coverIn(fresh)?.dataset.view).toBe('world');
    store.set(MAP_VIEW_KEY, view());
    const back = box();
    showMapCover(back);
    expect(coverIn(back)?.dataset.view).toBe('saved');
    expect(coverIn(back)?.style.backgroundImage).toContain(PICTURE);
    removeMapCover(back);
    expect(coverIn(back)).toBeNull();
  });

  it('never flashes the world at a returning user before their data has loaded', () => {
    loaded = false;
    store.set(MAP_VIEW_KEY, view());
    const container = box();
    showMapCover(container);
    expect(coverIn(container)?.dataset.view).toBeUndefined();
    loaded = true;
    showMapCover(container);
    expect(coverIn(container)?.dataset.view).toBe('saved');
  });

  it('leaves out a picture of another shape, and ignores a broken or other-style view', () => {
    store.set(MAP_VIEW_KEY, view());
    const turned = box(600, 400);
    showMapCover(turned);
    expect(coverIn(turned)?.style.backgroundImage).not.toContain(PICTURE);
    for (const bad of ['{', view({ style: 'https://other/style' }), view({ zoom: 'x' }), view({ picture: 'https://elsewhere/x.jpg' })]) {
      store.set(MAP_VIEW_KEY, bad);
      expect(readSavedMapView()).toBeUndefined();
    }
  });

  it('puts the world picture where the map draws 20° N at its centre', () => {
    const at = worldPicturePlacement(400, 600);
    expect(at.size).toBe(1024);
    expect(at.x).toBeCloseTo(200 - 512);
    expect(at.y).toBeCloseTo(300 - 1024 * 0.44328, 1);
    expect(worldPicturePlacement(400, 1000).y).toBe(0);
  });

  it('waits for a pause in the taps', async () => {
    const container = box();
    document.dispatchEvent(new Event('pointerdown'));
    const started = performance.now();
    await untilQuiet(container);
    expect(performance.now() - started).toBeGreaterThanOrEqual(440);
  });
});

describe('keepMapView', () => {
  const context = { drawImage: jest.fn() };
  beforeEach(() => {
    context.drawImage.mockClear();
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    jest.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['x'], { type: 'image/jpeg' })));
  });
  afterEach(() => jest.restoreAllMocks());

  function keep(container: HTMLElement): () => void {
    let idle = (): void => undefined;
    const canvas = document.createElement('canvas');
    canvas.width = 1200; canvas.height = 1800;
    keepMapView({ getCanvas: () => canvas, getCenter: () => ({ lng: 1, lat: 2 }), getZoom: () => 5, on: (_event, listener) => { idle = listener; } }, container);
    return () => idle();
  }

  it('saves the view once at rest, small, and reads it back', async () => {
    const idle = keep(box());
    idle();
    idle();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(context.drawImage).toHaveBeenCalledTimes(1);
    expect(context.drawImage.mock.calls[0].slice(3)).toEqual([427, 640]);
    expect(readSavedMapView()).toMatchObject({ center: [1, 2], zoom: 5, width: 400, height: 600 });
  });

  it('takes no picture while my private daily track is drawn', () => {
    const container = box();
    container.dataset.trackPointCount = '3';
    keep(container)();
    expect(context.drawImage).not.toHaveBeenCalled();
  });
});
