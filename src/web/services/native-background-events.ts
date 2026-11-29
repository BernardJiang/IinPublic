/** Android's JavascriptInterface is synchronous even when its Kotlin method performs I/O.
 * Request the native journal on its executor and receive it as a WebView event instead. */
export interface NativeBackgroundEventsBridge {
  requestEvents?: (requestId: string) => boolean;
  acknowledgeAsync?: (idsJson: string) => boolean;
}

let nextRequest = 0;

export function readNativeBackgroundEvents(
  bridge: NativeBackgroundEventsBridge,
  timeoutMs = 60_000,
): Promise<BackgroundAgentEvent[]> {
  if (typeof bridge.requestEvents !== 'function') return Promise.resolve([]);
  const requestId = `events_${Date.now()}_${++nextRequest}`;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (events: BackgroundAgentEvent[]) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener('iinpublic-background-agent-events', receive);
      resolve(events);
    };
    const receive = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; payload?: string }>).detail;
      if (detail?.id !== requestId) return;
      try {
        const parsed = JSON.parse(detail.payload || '{}');
        finish(parseNativeBackgroundEvents(parsed?.events));
      } catch {
        finish([]);
      }
    };
    window.addEventListener('iinpublic-background-agent-events', receive);
    const timer = window.setTimeout(() => finish([]), timeoutMs);
    try {
      if (!bridge.requestEvents!(requestId)) finish([]);
    } catch {
      finish([]);
    }
  });
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max = 4_096): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

function talkBody(value: unknown): value is P2PMeshTalkBodyPayload {
  if (!record(value) || !record(value.talkData)) return false;
  return text(value.roomId, 512)
    && text(value.broadcastAt, 64)
    && text(value.talkId, 512)
    && text(value.authorId, 512)
    && text(value.authorName, 1_024)
    && text(value.title, 4_096)
    && Number.isSafeInteger(value.questionCount)
    && Number(value.questionCount) >= 0
    && Number(value.questionCount) <= 1_000;
}

function talkResponse(value: unknown): value is P2PMeshTalkResponsePayload {
  if (!record(value)) return false;
  return text(value.responseId, 512)
    && text(value.talkId, 512)
    && text(value.authorId, 512)
    && text(value.responderId, 512)
    && text(value.submittedAt, 64)
    && text(value.respondedAt, 64)
    && Number.isSafeInteger(value.version)
    && Number(value.version) >= 1
    && value.encryption === 'sea-ecdh-v1'
    && text(value.payloadCiphertext, 2 * 1024 * 1024)
    && value.transportMode === 'mesh-p2p';
}

function talkEvent(value: Record<string, unknown>): value is BackgroundAgentTalkEvent {
  if (value.kind !== 'incoming-talk' || !talkBody(value.payload)) return false;
  if (value.answers === undefined) return true;
  return Array.isArray(value.answers) && value.answers.length <= 1_000 && value.answers.every((answer) =>
    record(answer)
    && text(answer.questionId, 512)
    && text(answer.answerId, 512)
    && typeof answer.answerText === 'string'
    && answer.answerText.length <= 16_384
    && answer.mode === 'auto'
    && (answer.answerIds === undefined || (Array.isArray(answer.answerIds) && answer.answerIds.length <= 1_000 && answer.answerIds.every((id) => text(id, 512)))),
  );
}

function responseEvent(value: Record<string, unknown>): value is BackgroundAgentResponseEvent {
  return value.kind === 'talk-response'
    && talkResponse(value.payload)
    && (value.outcome === 'match' || value.outcome === 'mismatch')
    && (value.collectionSessionId === undefined || text(value.collectionSessionId, 512));
}

export function parseNativeBackgroundEvents(value: unknown): BackgroundAgentEvent[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, BACKGROUND_AGENT_MAX_EVENTS).filter((event): event is BackgroundAgentEvent =>
    record(event)
    && event.version === 1
    && text(event.id, 512)
    && text(event.createdAt, 64)
    && text(event.envelopeId, 512)
    && (talkEvent(event) || responseEvent(event)),
  );
}
import {
  BACKGROUND_AGENT_MAX_EVENTS,
  type BackgroundAgentEvent,
  type BackgroundAgentTalkEvent,
  type BackgroundAgentResponseEvent,
} from '../../shared/background-talk-agent';
import type { P2PMeshTalkBodyPayload, P2PMeshTalkResponsePayload } from '../../shared/p2p-mesh-protocol';
