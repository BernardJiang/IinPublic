/**
 * Pause and resume a Gun instance's outgoing peers (the node's link to its hub). Gun reconnects a
 * dropped peer only while its address is still in `opt.peers`, so a paused peer is taken out of
 * that list and its socket closed; resuming hands the same addresses back to `gun.opt`.
 */
type GunPeer = { url?: string; wire?: { close?: () => void } | null };

export function pauseGunPeers(gun: any): string[] {
  const opt = gun?.back?.('opt');
  const peers: Record<string, GunPeer> = opt?.peers ?? {};
  const urls: string[] = [];
  for (const [key, peer] of Object.entries(peers)) {
    const url = peer?.url || key;
    if (!/^(wss?|https?):\/\//.test(url)) continue; // only the peers this node dialled
    urls.push(url);
    delete peers[key];
    try { peer.wire?.close?.(); } catch { /* already closed */ }
    try { opt.mesh?.bye?.(peer); } catch { /* not met yet */ }
  }
  return urls;
}

export function resumeGunPeers(gun: any, urls: string[]): void {
  if (urls.length) gun?.opt?.({ peers: urls });
}
