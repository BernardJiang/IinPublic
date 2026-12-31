/** Loads MapLibre (its worker, the `pmtiles://` protocol and the map saved on this device) once, for every map in the app. */
import type { Map as MapLibreMap, MapOptions } from 'maplibre-gl';
import { CONFIG } from '../../shared/config';
import { MAP_PROTOCOL, SavedMap } from '../services/map-store';

type MapLibre = typeof import('maplibre-gl');

export const savedMap = new SavedMap();

/** What every map of the app starts with: its picture of the world, taken from this device where it was seen before. */
export function basemap(): Pick<MapOptions, 'style' | 'transformRequest'> {
  return {
    style: CONFIG.CHATROOM_MAP_STYLE_URL,
    transformRequest: (url, kind) => ({ url: /^https?:/.test(url) ? `${MAP_PROTOCOL}://${kind}/${url}` : url }),
  };
}

/** Draws what was missing without a network once there is one again, until the map is removed. */
export function completeMapWhenBack(map: MapLibreMap): void {
  const online = (): void => savedMap.back();
  window.addEventListener('online', online);
  const stop = savedMap.whenBack(() => {
    for (const [id, source] of Object.entries(map.getStyle()?.sources ?? {})) if (/^(vector|raster)/.test(source.type)) map.refreshTiles(id);
  });
  map.once('remove', () => { window.removeEventListener('online', online); stop(); });
}

async function answerFromDevice({ url, type }: { url: string; type?: string }, stopped: AbortController): Promise<{ data: unknown }> {
  const [, kind, address] = /^[^:]+:\/\/([^/]*)\/(.*)$/.exec(url)!;
  const { data } = await savedMap.load(address!, kind!, stopped.signal);
  if (type !== 'json' && type !== 'string') return { data };
  const text = new TextDecoder().decode(data);
  return { data: type === 'json' ? JSON.parse(text) as unknown : text };
}

let mapLibrePromise: Promise<MapLibre> | undefined;

/**
 * Arabic, Hebrew and other right-to-left labels need MapLibre's RTL text plugin: without it
 * the map draws their letters left to right and unjoined (reported on the Arabic map by a
 * closed-test tester, 2026-12-08). The plugin ships with the app (no CDN, works offline) as a
 * `.mjs` asset, which the worker imports instead of eval'ing (CSP). `lazy` loads it only once
 * a tile actually has RTL text.
 */
export function rtlTextPluginUrl(): string {
  return new URL(
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('mapbox-gl-rtl-text-plugin?maplibreRtlAsset') as string,
    window.location.href,
  ).toString();
}

function registerRtlTextPlugin(maplibre: MapLibre): void {
  if (maplibre.getRTLTextPluginStatus() !== 'unavailable') return;
  maplibre.setRTLTextPlugin(rtlTextPluginUrl(), true).catch((error: unknown) => {
    // Labels stay readable left to right; the map itself must not fail over this.
    console.warn('[map] RTL text plugin failed to load', error);
  });
}

export function loadMapLibre(): Promise<MapLibre> {
  if (!mapLibrePromise) {
    mapLibrePromise = Promise.all([
      import('maplibre-gl'),
      import('maplibre-gl/dist/maplibre-gl.css'),
      import('pmtiles'),
    ])
      .then(([maplibre, , pmtiles]) => {
        // MapLibre v6 cannot reliably infer its ESM worker after Webpack rewrites
        // import.meta.url. Explicitly register the bundled worker before creating a map.
        // The worker imports maplibre-gl-shared.mjs by a relative path, so reference that
        // asset too and verify Webpack kept both files in the same emitted directory.
        const workerUrl = new URL(
          // eslint-disable-next-line @typescript-eslint/no-var-requires
          require('maplibre-gl/dist/maplibre-gl-worker.mjs?maplibreWorkerAsset') as string,
          window.location.href,
        );
        const sharedUrl = new URL(
          // eslint-disable-next-line @typescript-eslint/no-var-requires
          require('maplibre-gl/dist/maplibre-gl-shared.mjs?maplibreWorkerAsset') as string,
          window.location.href,
        );
        if (new URL('.', workerUrl).toString() !== new URL('.', sharedUrl).toString()) {
          throw new Error('MapLibre worker assets must be emitted as siblings');
        }
        maplibre.setWorkerUrl(workerUrl.toString());
        registerRtlTextPlugin(maplibre);
        // docs/TODO.md "smaller independent work": registering the `pmtiles://` protocol
        // is a no-op unless a style/source actually references it, so this is safe to do
        // unconditionally rather than gating it on a config flag. It's what makes
        // `CHATROOM_MAP_STYLE_URL` (already self-hoster-overridable via
        // IINPUBLIC_MAP_STYLE_URL) usable with a single self-hosted/decentralized
        // `.pmtiles` archive: a self-hoster's own style.json can point a source at
        // `pmtiles://<url-or-local-path-to-file>.pmtiles`, needing no tile SERVER at
        // all — just one static file, servable from the same box (or IPFS) that already
        // hosts everything else. The default shipped style (OpenFreeMap Liberty) never
        // uses this scheme, so registering it changes nothing for the default config.
        const protocol = new pmtiles.Protocol();
        maplibre.addProtocol('pmtiles', protocol.tile);
        maplibre.addProtocol(MAP_PROTOCOL, answerFromDevice);
        return maplibre;
      })
      .catch((error: unknown) => {
        // A temporary chunk/network failure should not permanently disable Map view.
        mapLibrePromise = undefined;
        throw error;
      });
  }
  return mapLibrePromise;
}
