import { p2pSessionsSnapshot } from '../services/p2p-webrtc-session';

/**
 * Diagnostics for e2e dumps: why an offer was not listed (`__iinpublic_intake_rejections`) and
 * each graph arrival's intake step (`__iinpublic_intake_trace`). Newest entries only, capped.
 */
type DiagnosticsWindow = { __iinpublic_intake_rejections?: unknown[]; __iinpublic_intake_trace?: unknown[] };

function append(key: keyof DiagnosticsWindow, entry: Record<string, unknown>, cap: number): void {
  if (typeof window === 'undefined') return;
  const target = window as unknown as DiagnosticsWindow;
  const log = (target[key] ||= []);
  log.push({ ...entry, at: Date.now() });
  if (log.length > cap) log.splice(0, log.length - cap);
}

export function noteIntakeRejection(entry: { senderId: string; talkId: string; reason?: string; deliveryRoom: string | null; myRoom: string | null }): void {
  append('__iinpublic_intake_rejections', entry, 50);
}

export function noteIntakeStep(talkId: string, from: string, step: 'room-starting' | 'over-budget' | 'accepted' | 'not-accepted'): void {
  append('__iinpublic_intake_trace', { talkId, from, step }, 200);
}

/** Each WebRTC session's state and the frames it dropped silently (`p2p-webrtc-session.ts`). */
if (typeof window !== 'undefined') (window as unknown as { __iinpublic_p2p_sessions?: () => unknown })
  .__iinpublic_p2p_sessions = p2pSessionsSnapshot;
