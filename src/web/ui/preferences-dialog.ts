import { autoManualButtonHtml } from './auto-manual-button';
import type { UiTranslationKey } from './ui-translations';

export type AnswerPreferenceUiMode = 'auto' | 'manual';

/** One remembered answer as the dialog shows it (`answer-preference-mutations.ts`). */
export type PreferenceDisplayMap = Record<string, {
  answerId: string;
  answerText: string;
  mode: string;
  contextVersion?: number;
  questionText?: string;
  allAnswers?: Array<{ id: string; text: string }>;
  timestamp?: string;
}>;

type PreferencesDialogOptions = {
  getPreferences: () => PreferenceDisplayMap;
  escapeHtml: (text: string) => string;
  updateAnswer: (key: string, answerId: string, answerText: string) => void;
  updateMode: (key: string, mode: AnswerPreferenceUiMode) => void;
  deletePreference: (key: string) => void;
  clearAll: () => void;
  notify: (message: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
  text?: (key: UiTranslationKey) => string;
  formatDate?: (date: Date) => string;
};

/** Opens the dialog; `refresh` redraws it from `getPreferences` (a list that arrives later). */
export function showPreferencesDialog(options: PreferencesDialogOptions): { refresh: () => void } {
  const text = (key: UiTranslationKey, fallback: string): string => options.text?.(key) || fallback;
  const format = (key: UiTranslationKey, fallback: string, values: Record<string, string | number>): string =>
    Object.entries(values).reduce(
      (result, [name, value]) => result.replaceAll(`{${name}}`, String(value)),
      text(key, fallback),
    );
  const formatDate = (date: Date): string => options.formatDate?.(date) || date.toLocaleString();
  const normalizeMode = (mode: string, contextVersion?: number): AnswerPreferenceUiMode => {
    if (mode === 'whenever') return 'auto';
    if ((mode === 'auto' || mode === 'temporary') && contextVersion === 2) return 'auto';
    return 'manual';
  };
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.id = 'preferences-modal';

  const closeModal = (): void => {
    if (document.body.contains(modal)) {
      document.body.removeChild(modal);
    }
  };

  const render = (): void => {
    const preferences = options.getPreferences();
    const preferenceEntries = Object.entries(preferences);

    modal.innerHTML = `
      <div class="modal-content size-l modal-fullscreen" style="max-width: 800px; max-height: 90vh; overflow-y: auto;">
        <div class="modal-header">
          <h2 class="modal-title">${text('preferencesAnswersTitle', 'My Answers')}</h2>
          <button class="close-button" id="close-preferences-modal" style="background: none; border: none; font-size: 24px; cursor: pointer; color: #666;">&times;</button>
        </div>
        <div>
          ${
            preferenceEntries.length === 0
              ? `<p style="text-align: center; color: #666;">${text('preferencesNoAnswers', 'No answered questions yet. When you answer a question, it will appear here and you can manage your preferences.')}</p>`
              : `
            <p class="preference-note">${format('preferencesSummary', '{count} answered.', { count: preferenceEntries.length })} ${text('preferencesModeHelp', 'Auto: your chatbot gives this answer next time. Manual: you are asked again.')}</p>
            <div>
              ${preferenceEntries
                .map(([key, pref]) => {
                  const question = pref.questionText || text('preferencesQuestionFallback', 'Question');
                  const editable = !!pref.allAnswers && pref.allAnswers.length > 0;
                  return `
                  <div class="preference-item">
                    <div class="preference-question">${options.escapeHtml(question)}</div>
                    <div class="preference-answer">
                      ${editable
                        ? `<select class="form-input answer-select" data-pref-key="${key}" aria-label="${options.escapeHtml(`${text('preferencesYourAnswer', 'Your Answer:')} ${question}`)}">
                          ${pref.allAnswers!.map((answer) => `<option value="${answer.id}" ${answer.id === pref.answerId ? 'selected' : ''}>${options.escapeHtml(answer.text)}</option>`).join('')}
                        </select>`
                        : `<span class="preference-answer-text">${options.escapeHtml(pref.answerText)}</span>`}
                      ${autoManualButtonHtml({
                        name: `mode-${key}`,
                        label: question,
                        inputClass: 'mode-radio',
                        auto: { value: 'auto', attributes: { 'pref-key': key, mode: 'auto' } },
                        manual: { value: 'manual', attributes: { 'pref-key': key, mode: 'manual' } },
                        chosen: normalizeMode(pref.mode, pref.contextVersion),
                        words: { auto: text('responseAuto', 'Auto'), manual: text('responseManual', 'Manual') },
                      })}
                    </div>
                    ${editable ? '' : `<div class="preference-note">${text('preferencesOptionsUnavailable', '(Other options not available - answer this question again to enable editing)')}</div>`}
                    <div class="preference-foot">
                      <span>${format('preferencesLastAnswered', 'Last answered: {date}', { date: pref.timestamp ? formatDate(new Date(pref.timestamp)) : text('preferencesUnavailable', 'N/A') })}</span>
                      <button type="button" class="btn btn-small btn-danger-quiet delete-pref-btn" data-pref-key="${key}">🗑️ ${text('preferencesDelete', 'Delete')}</button>
                    </div>
                  </div>
                `;
                })
                .join('')}
            </div>
            <div style="margin-top: 20px; padding-top: 15px; border-top: 1px solid var(--border);">
              <button
                id="clear-all-prefs-btn"
                style="background: var(--danger); color: white; border: none; border-radius: 8px; padding: 12px 24px; cursor: pointer; font-weight: 600; font-size: 1em;"
              >
                🗑️ ${text('preferencesClearAll', 'Clear All Answers')}
              </button>
            </div>
          `
          }
        </div>
      </div>
    `;

    const closeBtn = modal.querySelector('#close-preferences-modal');
    closeBtn?.addEventListener('click', closeModal);

    modal.querySelectorAll('.answer-select').forEach((select) => {
      select.addEventListener('change', (event) => {
        const target = event.currentTarget as HTMLSelectElement;
        const key = target.dataset.prefKey;
        if (!key) return;
        const newAnswerId = target.value;
        const newAnswerText = target.options[target.selectedIndex]?.text || '';
        options.updateAnswer(key, newAnswerId, newAnswerText);
      });
    });

    modal.querySelectorAll('.mode-radio').forEach((radio) => {
      radio.addEventListener('change', (event) => {
        const target = event.currentTarget as HTMLInputElement;
        const key = target.dataset.prefKey;
        if (!key) return;
        options.updateMode(key, target.value as AnswerPreferenceUiMode);
        render();
      });
    });

    modal.querySelectorAll('.delete-pref-btn').forEach((btn) => {
      btn.addEventListener('click', (event) => {
        const key = (event.currentTarget as HTMLElement).dataset.prefKey;
        if (!key) return;
        options.deletePreference(key);
        render();
      });
    });

    const clearAllBtn = modal.querySelector('#clear-all-prefs-btn');
    clearAllBtn?.addEventListener('click', () => {
      if (!confirm(text('preferencesClearConfirm', 'Are you sure you want to clear all saved answers?'))) return;
      options.clearAll();
      render();
    });
  };

  render();

  modal.addEventListener('click', (event) => {
    if (event.target === modal) {
      closeModal();
    }
  });

  document.body.appendChild(modal);
  return { refresh: () => { if (document.body.contains(modal)) render(); } };
}
