import type { UiTranslationKey } from './ui-translations';

/**
 * The one line above a list on a phone (UI-9): what the list shows, and "Filters ▾" at its end.
 * With no filter set it counts what is below; with one set it names the filter instead, in the
 * accent color, so nobody wonders where their Talks went. A tap opens the filters.
 */
type Text = (key: UiTranslationKey) => string;

const quoted = (value: string): string => `“${value}”`;

/** What narrows or reorders the list now, in words, in the order of the controls. */
export function activeFilterWords(content: HTMLElement, text: Text): string[] {
  const words: string[] = [];
  // Check boxes of one kind are named together: "Tag, Flow" when the other types are off.
  const groups = new Map<string, HTMLInputElement[]>();
  content.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((box) => {
    const name = box.dataset.filterGroup || box.className || box.id;
    groups.set(name, [...(groups.get(name) ?? []), box]);
  });
  for (const boxes of groups.values()) {
    if (boxes.every((box) => box.checked === box.defaultChecked)) continue;
    const on = boxes.filter((box) => box.checked)
      .map((box) => box.closest('label')?.querySelector('.talks-filter-label, .me-talk-type-label, .me-tag-state-label')?.textContent?.trim() || box.value);
    words.push(on.length ? on.join(', ') : text('filterNothing'));
  }
  content.querySelectorAll<HTMLSelectElement>('select').forEach((select) => {
    const usual = Array.from(select.options).find((option) => option.defaultSelected) ?? select.options[0];
    const chosen = select.selectedOptions[0];
    if (chosen && usual && chosen !== usual) words.push(chosen.textContent?.trim() || chosen.value);
  });
  content.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"])').forEach((input) => {
    const value = input.value.trim();
    if (!value) return;
    words.push(input.type === 'date' ? `${/from$/.test(input.id) ? '≥' : '≤'} ${value}` : quoted(value));
  });
  return words;
}

/** Redraws the line of `#<view>-view`: `plain` when no filter is set. */
export function syncFilterSummary(view: 'talks' | 'contacts' | 'me', plain: string, text: Text): void {
  const bar = document.querySelector<HTMLElement>(`#${view}-view .filter-bar`);
  const summary = bar?.querySelector<HTMLElement>('.filter-summary');
  const content = bar?.querySelector<HTMLElement>('.filter-bar-content');
  if (!bar || !summary || !content) return;
  const words = activeFilterWords(content, text);
  // The chip beside it names what the list is narrowed to already.
  const narrowed = bar.querySelector<HTMLElement>('.focus-chip')?.hidden === false;
  const line = narrowed ? '' : words.length ? words.join(' · ') : plain;
  bar.classList.toggle('is-filtered', words.length > 0 && !narrowed);
  if (summary.textContent !== line) summary.textContent = line;
}
