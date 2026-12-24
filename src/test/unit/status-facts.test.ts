import { prepareStatusFacts, type StatusFactsInput } from '../../core/status-facts';
import type { ExchangeRecord } from '../../core/exchanges';
import type { TagGraph, TagNode } from '../../core/tag-graph';

const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const ago = (hours: number): string => new Date(NOW - hours * 3_600_000).toISOString();
const exchange = (peerId: string, talkId: string, hours: number, more: Partial<ExchangeRecord> = {}): ExchangeRecord => ({
  peerId, peerName: peerId, talkId, title: talkId, outcome: 'mismatch', direction: 'sent', date: ago(hours), ...more,
});
const tag = (label: string, likers: string[], mine: boolean): TagNode => ({
  key: label, label, likers: new Map(likers.map((id) => [id, `${id} old`])), passers: new Map(), mine, talkIds: [label],
});
const graph = (...nodes: TagNode[]): TagGraph => ({ tags: new Map(nodes.map((node) => [node.key, node])), byId: new Map() });
const input = (more: Partial<StatusFactsInput> = {}): StatusFactsInput => ({
  exchanges: [], graph: null, waiting: 0, now: NOW, notPeople: new Set(['support']), nameOf: (_id, fallback) => fallback, ...more,
});

describe('prepareStatusFacts', () => {
  it('has nothing to tell when nothing happened', () => {
    expect(prepareStatusFacts(input())).toEqual([]);
    expect(prepareStatusFacts(input({ online: 1 }))).toEqual([]);
  });

  it('counts the answers others gave in the last 24 hours, not mine to them, not old ones', () => {
    const [fact] = prepareStatusFacts(input({ exchanges: [
      exchange('ann', 'pizza', 1), exchange('ben', 'pizza', 23), exchange('ben', 'jazz', 25),
      exchange('ann', 'jazz', 1, { direction: 'received' }), exchange('support', 'help', 1),
    ] }));
    expect(fact).toEqual({ id: 'new-answers', count: 2, talkIds: ['pizza'] });
  });

  it('names the newest match, whichever way it went', () => {
    const facts = prepareStatusFacts(input({ exchanges: [
      exchange('ann', 'pizza', 50, { outcome: 'match' }),
      exchange('ben', 'jazz', 30, { outcome: 'match', direction: 'received' }),
      exchange('cy', 'chess', 29),
    ] }));
    expect(facts).toEqual([{ id: 'last-match', count: 1, title: 'jazz', person: { id: 'ben', name: 'ben' } }]);
  });

  it('names the person most like me and the tag most people like', () => {
    const facts = prepareStatusFacts(input({
      graph: graph(tag('coffee', ['ann', 'ben', 'support'], true), tag('jazz', ['ben'], true), tag('golf', ['ann'], false)),
      waiting: 3, online: 14,
    }));
    expect(facts.map((fact) => fact.id)).toEqual(['waiting', 'most-alike', 'top-tag', 'online']);
    expect(facts[1]).toEqual({ id: 'most-alike', count: 2, person: { id: 'ben', name: 'ben old' } });
    expect(facts[2]).toEqual({ id: 'top-tag', count: 2, title: 'coffee', peerIds: ['ann', 'ben'] });
  });

  it('does not call a tag popular that one person likes', () => {
    expect(prepareStatusFacts(input({ graph: graph(tag('golf', ['ann'], false)) }))).toEqual([]);
  });
});
