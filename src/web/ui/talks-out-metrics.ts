import type { TalkStatsView } from '../../shared/talk-stats';
import type { CreatorReplyRow } from './creator-replies-view';

export type OutTalkMetrics = {
  responses: number;
  matches: number;
  ignores: number;
  mismatches: number;
  matchRate: number;
  latestResponseAt: number;
  unreviewed: boolean;
  weighted: number;
};

/** The figures of my own Talks that their order in the list goes by, each counted once per drawing. */
export function createOutTalkMetrics(options: {
  stats: Record<string, TalkStatsView>;
  replies: CreatorReplyRow[];
  conversations: Record<string, any>;
  unreviewed: (talkId: string, stats: TalkStatsView | undefined) => boolean;
}): (talkId: string) => OutTalkMetrics {
  const repliesByTalk = new Map<string, CreatorReplyRow[]>();
  for (const reply of options.replies) {
    const replies = repliesByTalk.get(reply.talkId);
    if (replies) replies.push(reply);
    else repliesByTalk.set(reply.talkId, [reply]);
  }
  const conversationsByTalk = new Map<string, number>();
  for (const conversation of Object.values(options.conversations)) {
    const talkId = conversation.talkId;
    if (talkId) conversationsByTalk.set(talkId, (conversationsByTalk.get(talkId) ?? 0) + 1);
  }
  const metricsByTalk = new Map<string, OutTalkMetrics>();
  return (talkId: string): OutTalkMetrics => {
    const cached = metricsByTalk.get(talkId);
    if (cached) return cached;
    const stats = options.stats[talkId];
    const replies = repliesByTalk.get(talkId) ?? [];
    const derivedMatches = conversationsByTalk.get(talkId) ?? 0;
    const matches = Math.max(stats?.matches ?? 0, derivedMatches, replies.filter((reply) => reply.outcome === 'match').length);
    const responses = Math.max(stats?.responses ?? 0, derivedMatches, replies.length);
    const ignores = Math.max(stats?.ignores ?? 0, replies.filter((reply) => reply.outcome === 'ignore').length);
    const mismatches = Math.max(0, replies.filter((reply) => reply.outcome === 'mismatch').length || responses - matches - ignores);
    const matchRate = responses > 0 ? matches / responses : 0;
    const latestResponseAt = stats?.latestObservedAt ?? 0;
    const unreviewed = options.unreviewed(talkId, stats);
    // Visible factors only: matches dominate, then match rate and reply volume; ignores/mismatches lower rank.
    const weighted = matches * 100 + Math.round(matchRate * 25) + Math.min(responses, 20) - ignores * 4 - mismatches * 2;
    const metrics = { responses, matches, ignores, mismatches, matchRate, latestResponseAt, unreviewed, weighted };
    metricsByTalk.set(talkId, metrics);
    return metrics;
  };
}
