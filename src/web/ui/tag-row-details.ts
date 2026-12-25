import { answersLinkHtml, currentTagGraph, placeLinkHtml, placesOf, tagPopularityFor } from './graph-focus';
import { graphOpenAttrs } from './graph-open';
import { tagNodeFor } from '../../core/tag-graph';
import type { UiTranslationKey } from './ui-translations';

type Deps = { escapeHtml: (text: string) => string; text: (key: UiTranslationKey) => string; answeredTalkIds?: ReadonlySet<string> };

/**
 * What a tag's pill no longer carries (UI-10): how popular it is, my answer on Me and the places
 * where it was exchanged. A long press on the pill shows it. '' when there is nothing to tell.
 */
export function tagRowDetailsHtml(talkId: string, topic: string, deps: Deps): string {
  const stats = tagPopularityFor([talkId]);
  const popularity = stats && (stats.likes > 0 || stats.passes > 0)
    ? `<div class="tag-details-popularity" data-testid="tag-popularity" data-likes="${stats.likes}" data-passes="${stats.passes}" data-rank="${stats.rank}">${deps.escapeHtml(
      deps.text('tagPopularityTitle')
        .replace('{likes}', String(stats.likes)).replace('{passes}', String(stats.passes)).replace('{rank}', String(stats.rank || '–')))}</div>`
    : '';
  const graph = popularity ? currentTagGraph() : null;
  const passers = [...((graph && tagNodeFor(graph, talkId)?.passers.keys()) ?? [])];
  const people = [
    stats && stats.likes > 0 ? `<span class="graph-link" data-testid="tag-likes-link" ${graphOpenAttrs({ to: 'likers', label: topic, talkIds: [talkId] })}>♡ ${stats.likes}</span>` : '',
    passers.length ? `<span class="graph-link" data-testid="tag-passes-link" ${graphOpenAttrs({ to: 'people', label: `✕ ${topic}`, peerIds: passers })}>✕ ${passers.length}</span>` : '',
  ].join('');
  const links = people + answersLinkHtml(topic, [talkId], deps) + placeLinkHtml(placesOf({ talkIds: [talkId] }), deps);
  if (!popularity && !links) return '';
  // The line break keeps the pill's word a word of its own in the row's text.
  return `\n<div class="talk-item-details tag-row-details" data-talk-id="${deps.escapeHtml(talkId)}" data-title="${deps.escapeHtml(topic)}" style="display:none;">${popularity}${links ? `<div class="tag-details-links">${links}</div>` : ''}</div>`;
}
