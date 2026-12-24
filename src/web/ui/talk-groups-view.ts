/**
 * How the Talks tab shows and changes my groups (talk-groups.ts), like app icons on Android:
 * - a group is one line, "📁 Weekend 4 · 2 to answer ▸"; a tap opens it for this visit;
 * - long-press a row and drag it onto another: a new group, and it asks for the name; onto a group:
 *   into it; out of its group: out. Without dragging: long-press, then ⋯ → Group;
 * - long-press a group's line (or its context menu): rename or ungroup.
 */
import { getMyTalks } from './my-talks-storage';
import { activateModalAccessibility } from './modal-accessibility';
import {
  createTalkGroup, dissolveTalkGroup, groupOf, moveToTalkGroup, readTalkGroups, renameTalkGroup,
  splitByTalkGroup, talkGroupKeys, TALK_GROUP_NAME_MAX, type TalkGroup,
} from './talk-groups';
import type { UiTranslationKey } from './ui-translations';
import { escapeHtml } from './ui-formatters';

export interface TalkGroupsViewDeps {
  t: (key: UiTranslationKey) => string;
  tf: (key: UiTranslationKey, params: Record<string, string | number>) => string;
  /** Draws the Talks list again. */
  refresh: () => void;
}

const HEADING = '.talk-group-heading';
const HOLD_MS = 500;
const DRAG_START_PX = 12;
const EDGE_PX = 70;
const opened = new Set<string>();
let deps: TalkGroupsViewDeps | null = null;
/** A row held by a long-press: from now on the finger moves the row, not the page. */
let holding = false;
let bound = false;

export function forgetOpenTalkGroups(): void {
  opened.clear();
}

/** The ids of a row on the screen (or of the Talk behind it). */
export function talkGroupKeysOfRow(row: HTMLElement): string[] {
  const talkId = row.dataset.talkId || '';
  return talkGroupKeys(talkId, row.dataset.identityKey, getMyTalks()[talkId]?.fullTalk);
}

/** One entry of the drawn list: a row, or a piece of HTML of a group. */
export type GroupedRow<T> = { row: T; member: boolean } | { html: string };

/** My groups first, each as its line and, when open, its rows (tags before Talks); then the other rows. */
export function arrangeTalkGroups<T>(
  rows: readonly T[],
  options: { keysOf: (row: T) => string[]; isTag: (row: T) => boolean; needsAnswer: (row: T) => boolean },
  text: Pick<TalkGroupsViewDeps, 't' | 'tf'>,
): { grouped: Array<GroupedRow<T>>; rest: T[] } {
  const { groups, rest } = splitByTalkGroup(rows, options.keysOf);
  const grouped: Array<GroupedRow<T>> = [];
  for (const { group, rows: members } of groups) {
    const open = opened.has(group.id);
    const waiting = members.filter(options.needsAnswer).length;
    grouped.push({ html: `
      <div class="talk-group-heading" data-testid="talk-group-heading" data-group-id="${escapeHtml(group.id)}" role="button" tabindex="0" aria-expanded="${open}"><span aria-hidden="true">📁</span> <span class="talk-group-name one-line">${escapeHtml(group.name)}</span> <span class="starter-tag-group-count">${members.length}</span>${waiting ? ` <span class="talk-group-waiting">· ${escapeHtml(text.tf('talkGroupToAnswer', { count: waiting }))}</span>` : ''}</div>` });
    if (!open) continue;
    for (const row of [...members.filter(options.isTag), ...members.filter((member) => !options.isTag(member))]) grouped.push({ row, member: true });
    // Ends the group, so its last tags do not run together with the tags below it.
    grouped.push({ html: `<div class="talk-group-end" data-group-id="${escapeHtml(group.id)}"></div>` });
  }
  return { grouped, rest };
}

/** A tap or key on a group's line; false when `target` is not in one. */
export function toggleTalkGroup(target: HTMLElement): boolean {
  const id = target.closest<HTMLElement>(`#talks-list ${HEADING}`)?.dataset.groupId;
  if (!id) return false;
  if (!opened.delete(id)) opened.add(id);
  deps?.refresh();
  document.querySelector<HTMLElement>(`#talks-list ${HEADING}[data-group-id="${id}"]`)?.focus({ preventScroll: true });
  return true;
}

type Drop = { into: string } | { withRow: HTMLElement } | { out: true } | null;

/** What letting go of `row` over `target` does. Exported for tests. */
export function dropOn(row: HTMLElement, target: Element | null): Drop {
  if (!target?.closest('#talks-list')) return null;
  const own = groupOf(talkGroupKeysOfRow(row))?.id;
  const other = target.closest<HTMLElement>('.talk-list-item');
  if (other === row) return null;
  const over = target.closest<HTMLElement>(`${HEADING}, .talk-group-end`)?.dataset.groupId
    ?? (other ? groupOf(talkGroupKeysOfRow(other))?.id : undefined);
  if (over) return over === own ? null : { into: over };
  if (own) return { out: true };
  return other && other.dataset.role !== 'ignored' ? { withRow: other } : null;
}

function drop(row: HTMLElement, onto: Drop): void {
  if (!onto || !deps) return;
  const keys = talkGroupKeysOfRow(row);
  if ('withRow' in onto) {
    openNameDialog('', (name) => { createTalkGroup(name, [talkGroupKeysOfRow(onto.withRow), keys]); });
    return;
  }
  moveToTalkGroup([keys], 'into' in onto ? onto.into : null);
  deps.refresh();
}

/**
 * The row under a long-press can be carried from here until the finger lifts. `onDrag` runs once,
 * when it starts to move (the details the long-press opened close again).
 */
export function holdRowForDrag(row: HTMLElement, startX: number, startY: number, onDrag: () => void): void {
  holding = true;
  let ghost: HTMLElement | null = null;
  let marked: Element | null = null;
  let at = { x: startX, y: startY };
  let scroll = 0;
  const box = row.getBoundingClientRect();
  const scroller = document.getElementById('talks-view-content');
  const under = (): Element | null => document.elementFromPoint?.(at.x, at.y) ?? null;
  const mark = (): void => {
    const onto = dropOn(row, under());
    const next = !onto || 'out' in onto ? null
      : 'withRow' in onto ? onto.withRow : document.querySelector(`#talks-list ${HEADING}[data-group-id="${onto.into}"]`);
    if (next === marked) return;
    marked?.classList.remove('is-group-target');
    next?.classList.add('is-group-target');
    marked = next;
  };
  // Near the top or bottom edge the list moves along.
  const step = (): void => {
    if (!ghost) return;
    const edges = scroller?.getBoundingClientRect();
    if (scroller && edges) {
      const speed = at.y < edges.top + EDGE_PX ? -8 : at.y > edges.bottom - EDGE_PX ? 8 : 0;
      if (speed) { scroller.scrollTop += speed; mark(); }
    }
    scroll = window.requestAnimationFrame(step);
  };
  const move = (event: PointerEvent): void => {
    at = { x: event.clientX, y: event.clientY };
    if (!ghost) {
      if (Math.hypot(at.x - startX, at.y - startY) < DRAG_START_PX) return;
      onDrag();
      ghost = row.cloneNode(true) as HTMLElement;
      ghost.classList.add('talk-group-ghost');
      ghost.classList.remove('is-selected');
      ghost.removeAttribute('data-talk-id');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.style.width = `${box.width}px`;
      document.body.appendChild(ghost);
      row.classList.add('is-carried');
      scroll = window.requestAnimationFrame(step);
    }
    ghost.style.transform = `translate(${box.left + at.x - startX}px, ${box.top + at.y - startY}px)`;
    mark();
  };
  const end = (event: Event): void => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    window.cancelAnimationFrame(scroll);
    holding = false;
    const carried = !!ghost;
    ghost?.remove();
    ghost = null;
    row.classList.remove('is-carried');
    marked?.classList.remove('is-group-target');
    if (carried && event.type === 'pointerup') drop(row, dropOn(row, under()));
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

/** Bound once; `next` is what the latest draw of the list was given. */
export function bindTalkGroups(next: TalkGroupsViewDeps): void {
  deps = next;
  const list = document.getElementById('talks-list');
  if (list && list.dataset.groupsBound !== '1') {
    list.dataset.groupsBound = '1';
    // Only a listener that is not passive can keep the page from scrolling under a carried row.
    list.addEventListener('touchmove', (event) => { if (holding && event.cancelable) event.preventDefault(); }, { passive: false });
  }
  if (bound) return;
  bound = true;
  const headingAt = (target: EventTarget | null): string =>
    (target as HTMLElement | null)?.closest?.<HTMLElement>(`#talks-list ${HEADING}`)?.dataset.groupId || '';
  window.addEventListener('contextmenu', (event) => {
    if (holding) event.preventDefault();
    const id = headingAt(event.target);
    if (!id) return;
    event.preventDefault();
    openGroupDialog(id);
  });
  window.addEventListener('pointerdown', (event) => {
    const id = event.button === 0 ? headingAt(event.target) : '';
    if (!id) return;
    const { clientX, clientY } = event;
    const stop = (): void => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', moved);
    };
    const moved = (move: PointerEvent): void => {
      if (Math.hypot(move.clientX - clientX, move.clientY - clientY) >= DRAG_START_PX) stop();
    };
    const timer = window.setTimeout(() => {
      stop();
      // The click this press ends in must not open the group too.
      window.addEventListener('pointerup', () => {
        const swallow = (click: MouseEvent): void => { click.stopPropagation(); click.preventDefault(); };
        window.addEventListener('click', swallow, { once: true, capture: true });
        window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      }, { once: true, capture: true });
      openGroupDialog(id);
    }, HOLD_MS);
    window.addEventListener('pointermove', moved);
    window.addEventListener('pointerup', stop, { once: true });
    window.addEventListener('pointercancel', stop, { once: true });
  }, { passive: true });
}

/** `body` and the buttons in a small dialog; `save` returns false to keep it open. */
function openDialog(options: { title: string; body: string; extra?: string; save: (modal: HTMLElement) => boolean; onExtra?: () => void }): void {
  if (!deps || document.getElementById('talk-group-modal')) return;
  const { t, refresh } = deps;
  const opener = document.activeElement as HTMLElement | null;
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.id = 'talk-group-modal';
  modal.dataset.testid = 'talk-group-modal';
  modal.innerHTML = `
    <div class="modal-content size-s" role="dialog" aria-modal="true" aria-labelledby="talk-group-title">
      <div class="modal-header"><h3 class="modal-title" id="talk-group-title">${escapeHtml(options.title)}</h3></div>
      ${options.body}
      <div class="modal-actions">
        ${options.extra ? `<button type="button" class="btn" id="talk-group-extra" data-testid="talk-group-extra">${escapeHtml(options.extra)}</button>` : ''}
        <button type="button" class="btn" id="talk-group-cancel">${escapeHtml(t('cancel'))}</button>
        <button type="button" class="btn primary-btn" id="talk-group-save" data-testid="talk-group-save">${escapeHtml(t('save'))}</button>
      </div>
      <p class="talk-group-note">${escapeHtml(t('talkGroupPrivate'))}</p>
    </div>`;
  document.body.appendChild(modal);
  let deactivate = (): void => {};
  const close = (): void => { deactivate(); modal.remove(); };
  const save = (): void => {
    if (!options.save(modal)) {
      const input = modal.querySelector<HTMLInputElement>('#talk-group-name');
      input?.setAttribute('aria-invalid', 'true');
      input?.focus();
      return;
    }
    close();
    refresh();
  };
  modal.querySelector('#talk-group-save')?.addEventListener('click', save);
  modal.querySelector('#talk-group-cancel')?.addEventListener('click', close);
  modal.querySelector('#talk-group-extra')?.addEventListener('click', () => { options.onExtra?.(); close(); refresh(); });
  modal.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.target as HTMLElement).id === 'talk-group-name') save();
  });
  const input = modal.querySelector<HTMLInputElement>('#talk-group-name');
  deactivate = activateModalAccessibility(modal, {
    initialFocus: input && !input.closest('[hidden]') ? input : modal.querySelector<HTMLElement>('input:checked'),
    restoreFocusTo: opener,
    onEscape: close,
  });
}

const nameField = (value: string, hidden = false): string => `
  <label class="talk-group-field" id="talk-group-name-field"${hidden ? ' hidden' : ''}>
    <span>${escapeHtml(deps!.t('talkGroupName'))}</span>
    <input type="text" class="form-input" id="talk-group-name" data-testid="talk-group-name" value="${escapeHtml(value)}" maxlength="${TALK_GROUP_NAME_MAX}" autocomplete="off" enterkeyhint="done">
  </label>`;

const typedName = (modal: HTMLElement): string => (modal.querySelector<HTMLInputElement>('#talk-group-name')?.value || '').trim();

function openNameDialog(value: string, apply: (name: string) => void): void {
  if (!deps) return;
  openDialog({
    title: deps.t('talkGroupNew'),
    body: nameField(value),
    save: (modal) => { const name = typedName(modal); if (name) apply(name); return !!name; },
  });
}

/** Rename or ungroup. */
function openGroupDialog(id: string): void {
  const group = readTalkGroups().find((candidate) => candidate.id === id);
  if (!group || !deps) return;
  openDialog({
    title: deps.t('talkGroupAction'),
    body: nameField(group.name),
    extra: deps.t('talkGroupUngroup'),
    onExtra: () => dissolveTalkGroup(id),
    save: (modal) => { const name = typedName(modal); if (name) renameTalkGroup(id, name); return !!name; },
  });
}

/** ⋯ → Group on the selected row: pick a group, none, or make a new one. */
export function openChooseTalkGroup(row: HTMLElement): void {
  if (!deps) return;
  const keys = talkGroupKeysOfRow(row);
  const groups = readTalkGroups();
  if (groups.length === 0) {
    openNameDialog('', (name) => { createTalkGroup(name, [keys]); });
    return;
  }
  const own = groupOf(keys)?.id ?? '';
  const choice = (value: string, label: string): string =>
    `<label class="talk-group-choice"><input type="radio" name="talk-group" value="${escapeHtml(value)}"${value === own ? ' checked' : ''}> <span class="one-line">${escapeHtml(label)}</span></label>`;
  openDialog({
    title: deps.t('talkGroupAction'),
    body: `<div class="talk-group-choices" role="radiogroup" aria-labelledby="talk-group-title">
      ${choice('', deps.t('talkGroupNone'))}
      ${groups.map((group: TalkGroup) => choice(group.id, `📁 ${group.name}`)).join('')}
      ${choice('new', deps.t('talkGroupNew'))}
    </div>${nameField('', true)}`,
    save: (modal) => {
      const picked = modal.querySelector<HTMLInputElement>('input[name="talk-group"]:checked')?.value ?? '';
      if (picked !== 'new') {
        moveToTalkGroup([keys], picked || null);
        return true;
      }
      const name = typedName(modal);
      if (name) createTalkGroup(name, [keys]);
      return !!name;
    },
  });
  const modal = document.getElementById('talk-group-modal');
  modal?.addEventListener('change', () => {
    const making = modal.querySelector<HTMLInputElement>('input[name="talk-group"]:checked')?.value === 'new';
    modal.querySelector('#talk-group-name-field')?.toggleAttribute('hidden', !making);
    if (making) modal.querySelector<HTMLInputElement>('#talk-group-name')?.focus();
  });
}
