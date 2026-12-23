import { escapeHtml } from './ui-formatters';
import type { UiTranslationKey } from './ui-translations';

type PeerTransportDeps = {
  text: (key: UiTranslationKey) => string;
  formatRelativeTime: (date: Date) => string;
  getTransportStatus: () => { mode: string; fallbackReason?: string | null; lastHealthyAt?: string | null };
};

/** How messages travel to this person; on screen in debug view only (`main.css`). */
function transportLabel(mode: string, deps: PeerTransportDeps): string {
  if (mode === 'direct-p2p') return deps.text('transportDirectP2P');
  if (mode === 'server-relay') return deps.text('transportServerRelay');
  return deps.text('transportStarGun');
}

export function renderTransportHtml(deps: PeerTransportDeps): string {
  const status = deps.getTransportStatus();
  const fallbackText = status.fallbackReason
    ? deps.text('transportFallbackReason').replace('{reason}', status.fallbackReason)
    : status.mode === 'star-gun'
      ? deps.text('transportNoFallbackActive')
      : deps.text('transportNoFallbackReported');
  const lastHealthyText = status.lastHealthyAt
    ? deps.text('transportLastHealthyContact').replace('{time}', deps.formatRelativeTime(new Date(status.lastHealthyAt)))
    : deps.text('transportNoHealthyContact');
  return `
    <div class="peer-transport-status" data-transport-mode="${escapeHtml(status.mode)}" style="margin-bottom:12px;padding:10px 12px;border:1px solid var(--accent-soft);border-radius:10px;background:var(--accent-soft);color:var(--accent-text);font-size:0.86em;">
      <span style="font-weight:700;">${deps.text('peerChannelStatus')}:</span>
      ${transportLabel(status.mode, deps)}
      <div class="peer-transport-fallback" style="margin-top:4px;color:var(--text-secondary);">${escapeHtml(fallbackText)}</div>
      <div class="peer-transport-health" style="margin-top:2px;color:var(--text-secondary);">${escapeHtml(lastHealthyText)}</div>
    </div>
  `;
}
