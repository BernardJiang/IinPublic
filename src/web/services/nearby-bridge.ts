/** What the window asks of the Android shell about Nearby (`NearbyJavascriptBridge.kt`); the search itself runs in the node. */
export type NearbyBridge = {
  setNearbyExchangeMode?(mode: 'off' | 'while-open' | 'always', roomId: string): void;
  nearbyReadiness(): string;
  /** Android active-network health and NET_CAPABILITY_NOT_METERED; never contains SSID. */
  networkPathState?(): string;
  openNearbySettings(kind: string): void;
};

/** The bridge inside the Android app, else null. */
export function readNearbyBridge(win: unknown = typeof window !== 'undefined' ? window : undefined): NearbyBridge | null {
  const bridge = (win as { IinPublicNearby?: Partial<NearbyBridge> } | undefined)?.IinPublicNearby;
  return typeof bridge?.nearbyReadiness === 'function' ? bridge as NearbyBridge : null;
}
