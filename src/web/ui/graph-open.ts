/**
 * Every number leads to what it counts (UI-19): a figure carries where it leads (`graphOpenAttrs`),
 * and one listener follows it. A Survey's figures are the exception: its answers may stay anonymous
 * to me (spec FR-SV-4), so they lead to its totals and never to who answered.
 */
import { readExchanges } from '../services/exchange-view';
import {
  openContactsTopic, openGraphPage, tagKeyword, openMapPerson, openMeFocus, openPlace, openTalksFocus,
  type ReplyScope,
} from './graph-focus';
import { getMyTalks } from './my-talks-storage';
import { escapeHtml } from './ui-formatters';

export type GraphOpen =
  /** The answers behind a count, one row each: who, which Talk, what they said. */
  | { to: 'replies'; label: string; scope: ReplyScope }
  | { to: 'results'; talkId: string }
  | { to: 'person'; id: string; name: string }
  | { to: 'place'; roomId: string; name: string }
  | { to: 'talks'; label: string; talkIds: string[] }
  /** The Talks I exchanged with a person: all, one way, or only the matched ones. */
  | { to: 'personTalks'; id: string; label: string; direction?: 'sent' | 'received'; outcome?: 'match' }
  | { to: 'myAnswers'; label: string; talkIds: string[] }
  | { to: 'people'; label: string; peerIds: string[] }
  | { to: 'likers'; label: string; talkIds: string[] };

/** The attributes that make an element a link to `target` (within a tag that has no role yet). */
export function graphOpenAttrs(target: GraphOpen): string {
  return `data-graph-open="${escapeHtml(JSON.stringify(target))}" role="button" tabindex="0"`;
}

/** Whether this Talk is a survey of mine: its answers are shown as totals, never by name. */
export function isMySurvey(talkId: string): boolean {
  const mine = getMyTalks()[talkId] as { type?: string; fullTalk?: { type?: string }; role?: string } | undefined;
  const type = mine?.type || mine?.fullTalk?.type;
  if (type && mine?.role !== 'answered') return type === 'survey';
  return readExchanges().some((exchange) => exchange.talkId === talkId && exchange.type === 'survey' && exchange.direction !== 'received');
}

/** Who answered a Talk of mine, and what; for a survey its totals. */
export function openReplies(label: string, scope: ReplyScope): void {
  if (scope.talkId && isMySurvey(scope.talkId)) openGraphPage({ kind: 'results', talkId: scope.talkId });
  else openGraphPage({ kind: 'replies', label, scope });
}

export function followGraphOpen(target: GraphOpen): void {
  switch (target.to) {
    case 'replies': openReplies(target.label, target.scope); break;
    case 'results': openGraphPage({ kind: 'results', talkId: target.talkId }); break;
    case 'person': openMapPerson(target.id, target.name); break;
    case 'place': openPlace(target.roomId, target.name); break;
    case 'talks': openTalksFocus({ label: target.label, talkIds: target.talkIds }); break;
    case 'personTalks':
      openTalksFocus({
        label: target.label, talkIds: [], peerId: target.id,
        ...(target.direction && { direction: target.direction }), ...(target.outcome && { outcome: target.outcome }),
      });
      break;
    case 'myAnswers': openMeFocus({ label: target.label, talkIds: target.talkIds }); break;
    case 'people': openContactsTopic(target.label, { label: target.label, talkIds: [], isTag: false, peerIds: target.peerIds }); break;
    case 'likers': {
      const label = tagKeyword(target.label);
      openContactsTopic(label, { label, talkIds: target.talkIds, isTag: true });
      break;
    }
  }
}

let bound = false;
const replyCohorts = new WeakMap<HTMLElement, ReadonlySet<string>>();

/** Keep exact respondent and reply IDs private to this interactive result. */
export function setReplyCohort(root: HTMLElement, keys: ReadonlySet<string> | undefined): void {
  root.toggleAttribute('data-reply-cohort', !!keys);
  if (keys) replyCohorts.set(root, keys);
  else replyCohorts.delete(root);
}

/** Capture phase: a number inside a row opens what it counts, not the row. */
export function bindGraphOpen(): void {
  if (bound) return;
  bound = true;
  const follow = (event: Event): void => {
    const link = (event.target as HTMLElement | null)?.closest?.('[data-graph-open]') as HTMLElement | null;
    if (!link) return;
    event.stopPropagation();
    event.preventDefault();
    // Followed from a row's long-press details: put them back into their row first.
    if (link.closest('#item-details-popup')) document.getElementById('close-item-details-popup')?.click();
    const target = JSON.parse(link.dataset.graphOpen!) as GraphOpen;
    const root = link.closest<HTMLElement>('[data-reply-cohort]');
    if (target.to === 'replies' && root) {
      const keys = replyCohorts.get(root);
      if (keys) target.scope.replyKeys = keys;
    }
    followGraphOpen(target);
  };
  document.addEventListener('click', follow, true);
  document.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') follow(event); }, true);
}
