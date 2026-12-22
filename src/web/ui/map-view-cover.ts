/**
 * A picture in place of the map while the real one starts (owner, 2026-12-21). MapLibre prepares
 * tiles in a worker but must draw on the page's thread, which holds a slow phone for about a
 * second; it has no worker rendering. So the map view opens on a picture — the last view of this
 * device, or the world for a new user — and the real map starts behind it once the user has
 * stopped tapping.
 *
 * The saved view shows where I was, so it stays in the core's `appData` (never leaves the device,
 * erased with it), and no picture is taken while my private daily track is drawn.
 */
import { CONFIG } from '../../shared/config';
import { appDataLoaded, appStorage } from '../services/core-storage';
import { hasLayoutBox } from './map-frame-control';

export const MAP_VIEW_KEY = 'mapView';
export const WORLD_ZOOM = 1;
export const WORLD_CENTER: [number, number] = [0, 20];

const PICTURE_MAX_PX = 640;
const SAVE_EVERY_MS = 10_000;
const QUIET_MS = 500;
const QUIET_CAP_MS = 3_000;

export type SavedMapView = {
  v: 1; style: string; center: [number, number]; zoom: number; width: number; height: number; picture: string;
};

type PicturedMap = {
  getCanvas(): HTMLCanvasElement;
  getCenter(): { lng: number; lat: number };
  getZoom(): number;
  on(event: 'idle', listener: () => void): unknown;
};

export function readSavedMapView(): SavedMapView | undefined {
  if (!appDataLoaded()) return undefined;
  try {
    const view = JSON.parse(appStorage.getItem(MAP_VIEW_KEY) || 'null') as SavedMapView | null;
    if (view?.v !== 1 || view.style !== CONFIG.CHATROOM_MAP_STYLE_URL) return undefined;
    const numbers = [...view.center, view.zoom, view.width, view.height];
    if (numbers.length !== 5 || !numbers.every(Number.isFinite) || !view.picture.startsWith('data:image/')) return undefined;
    return view;
  } catch {
    return undefined;
  }
}

function worldPictureUrl(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return new URL(require('../assets/world-map.webp') as string, window.location.href).toString();
  } catch {
    return '';
  }
}

/** Where the world picture goes so it lies exactly under the real map at WORLD_CENTER / WORLD_ZOOM. */
export function worldPicturePlacement(width: number, height: number): { size: number; x: number; y: number } {
  const size = 512 * 2 ** WORLD_ZOOM;
  const latitude = (WORLD_CENTER[1] * Math.PI) / 180;
  const fromTop = 0.5 - Math.asinh(Math.tan(latitude)) / (2 * Math.PI);
  // Like the map, never show anything above or below the world when the world is tall enough.
  const y = size >= height ? Math.min(0, Math.max(height - size, height / 2 - fromTop * size)) : (height - size) / 2;
  return { size, x: width / 2 - (0.5 + WORLD_CENTER[0] / 360) * size, y };
}

function setPicture(cover: HTMLElement, url: string, position: string, size: string, repeat: string): void {
  Object.assign(cover.style, {
    backgroundImage: `url("${url}")`, backgroundPosition: position, backgroundSize: size, backgroundRepeat: repeat,
  });
}

function coverOf(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>(':scope > .chatroom-map-cover');
}

/** Show (or bring up to date) the picture; plain background until the device's data has loaded. */
export function showMapCover(container: HTMLElement): void {
  let cover = coverOf(container);
  if (!cover) {
    container.textContent = '';
    cover = document.createElement('div');
    cover.className = 'chatroom-map-cover';
    cover.dataset.testid = 'chatroom-map-cover';
    cover.setAttribute('aria-hidden', 'true');
    const credit = document.createElement('span');
    credit.textContent = 'OpenFreeMap · © OpenStreetMap';
    cover.appendChild(credit);
    container.appendChild(cover);
  }
  if (cover.dataset.view || !appDataLoaded()) return;
  const { width, height } = container.getBoundingClientRect();
  if (!width || !height) return;
  const saved = readSavedMapView();
  // A turned phone or resized window: the old picture would be the wrong piece of the map.
  const fits = saved && Math.abs(saved.width / saved.height - width / height) < 0.1 * (width / height);
  if (saved) {
    cover.dataset.view = 'saved';
    if (fits) setPicture(cover, saved.picture, 'center', 'cover', 'no-repeat');
    return;
  }
  cover.dataset.view = 'world';
  const world = worldPictureUrl();
  const at = worldPicturePlacement(width, height);
  if (world) setPicture(cover, world, `${at.x}px ${at.y}px`, `${at.size}px ${at.size}px`, 'repeat-x');
}

export function removeMapCover(container: HTMLElement): void {
  coverOf(container)?.remove();
}

let lastTouch = -Infinity;
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', () => { lastTouch = performance.now(); }, { capture: true, passive: true });
}

/** Wait for a pause in the user's taps (and the device's data), but not for ever. */
export async function untilQuiet(container: HTMLElement): Promise<void> {
  const started = performance.now();
  for (;;) {
    showMapCover(container);
    await new Promise((resolve) => setTimeout(resolve, 60));
    const now = performance.now();
    if (now - started > QUIET_CAP_MS || !hasLayoutBox(container)) return;
    if (now - lastTouch >= QUIET_MS && appDataLoaded()) return;
  }
}

/** Save the view each time the map comes to rest somewhere new, so quitting needs no last moment. */
export function keepMapView(map: PicturedMap, container: HTMLElement): void {
  let savedAt = -Infinity;
  let savedView = '';
  const save = (): void => {
    if (!appDataLoaded() || !hasLayoutBox(container)) return;
    if (Number(container.dataset.trackPointCount || '0') > 0) return;
    const { width, height } = container.getBoundingClientRect();
    const { lng, lat } = map.getCenter();
    const view = { v: 1 as const, style: CONFIG.CHATROOM_MAP_STYLE_URL, center: [lng, lat] as [number, number],
      zoom: map.getZoom(), width: Math.round(width), height: Math.round(height) };
    const signature = [lng.toFixed(5), lat.toFixed(5), view.zoom.toFixed(2), view.width, view.height].join();
    if (signature === savedView || performance.now() - savedAt < SAVE_EVERY_MS) return;
    // `idle` fires in the frame that drew the map: only now can its canvas be read.
    const source = map.getCanvas();
    const scale = Math.min(1, PICTURE_MAX_PX / Math.max(source.width, source.height));
    const small = document.createElement('canvas');
    small.width = Math.max(1, Math.round(source.width * scale));
    small.height = Math.max(1, Math.round(source.height * scale));
    const context = small.getContext('2d');
    if (!context) return;
    context.drawImage(source, 0, 0, small.width, small.height);
    savedAt = performance.now();
    savedView = signature;
    small.toBlob((blob) => {
      if (!blob) return;
      const reader = new FileReader();
      reader.onload = () => appStorage.setItem(MAP_VIEW_KEY, JSON.stringify({ ...view, picture: String(reader.result) }));
      reader.readAsDataURL(blob);
    }, 'image/jpeg', 0.6);
  };
  map.on('idle', save);
}
