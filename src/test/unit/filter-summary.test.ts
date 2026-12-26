/** @jest-environment jsdom */
import { renderAppShell } from '../../web/ui/app-shell';
import { syncFilterSummary } from '../../web/ui/filter-summary';
import { uiText, type UiTranslationKey } from '../../web/ui/ui-translations';

const text = (key: UiTranslationKey) => uiText('en', key);
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const line = (view: string) => document.querySelector(`[data-testid="${view}-filter-summary"]`)!.textContent;
const sync = (view: 'talks' | 'contacts' | 'me') => { syncFilterSummary(view, 'plain', text); return line(view); };

beforeEach(() => { document.body.innerHTML = '<div id="app"></div>';
  renderAppShell(document.getElementById('app')!, { text, languageOptions: [] }); });

it('with no filter set each page says what it holds', () => {
  for (const view of ['talks', 'contacts', 'me'] as const) {
    expect(sync(view)).toBe('plain');
    expect(document.querySelector(`#${view}-view .filter-bar`)!.classList.contains('is-filtered')).toBe(false);
  }
});

it('Talks: names what is still shown, a chosen option, a date and the search', () => {
  input('talks-filter-incoming').checked = false;
  document.querySelectorAll<HTMLInputElement>('.talks-type-checkbox').forEach((box) => { box.checked = ['tag', 'flow'].includes(box.value); });
  (document.getElementById('talks-filter-outcome') as HTMLSelectElement).value = 'match';
  input('talks-filter-query').value = 'bike';
  input('talks-filter-date-from').value = '2026-12-01';
  expect(sync('talks')).toBe('Out · Tag, Flow · Matched · “bike” · ≥ 2026-12-01');
  expect(document.querySelector('#talks-view .filter-bar')!.classList.contains('is-filtered')).toBe(true);
});

it('Contacts: the sort order counts; beside the chip that names the filter the line is empty', () => {
  (document.getElementById('contacts-sort-order') as HTMLSelectElement).value = 'shared-tags';
  expect(sync('contacts')).toBe('Most tags in common');
  document.getElementById('contacts-focus-chip')!.hidden = false;
  expect(sync('contacts')).toBe('');
});

it('Me: liked and passed tags both switched off is said too', () => {
  document.querySelectorAll<HTMLInputElement>('.me-tag-state-checkbox').forEach((box) => { box.checked = false; });
  expect(sync('me')).toBe('nothing');
});
