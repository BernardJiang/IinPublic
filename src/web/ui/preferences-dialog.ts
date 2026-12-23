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
  const modeLabel = (mode: AnswerPreferenceUiMode): string => {
    const keys: Record<AnswerPreferenceUiMode, UiTranslationKey> = {
      auto: 'preferencesAutoBadge',
      manual: 'preferencesManualBadge',
    };
    const fallbacks: Record<AnswerPreferenceUiMode, string> = {
      auto: 'Auto',
      manual: 'Manual',
    };
    return text(keys[mode], fallbacks[mode]);
  };
  const modeTone = (mode: AnswerPreferenceUiMode): string => {
    if (mode === 'auto') return 'background: var(--success-soft); color: var(--success-text);';
    return 'background: var(--danger-border); color: var(--danger-hover);';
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
        <div style="padding: 20px;">
          ${
            preferenceEntries.length === 0
              ? `<p style="text-align: center; color: #666;">${text('preferencesNoAnswers', 'No answered questions yet. When you answer a question, it will appear here and you can manage your preferences.')}</p>`
              : `
            <p style="margin-bottom: 20px; color: #666;">${format('preferencesSummary', 'You have answered {count} question(s). You can change your answers and decide how each exact question is handled next time.', { count: preferenceEntries.length })}</p>
            <div style="max-height: 500px; overflow-y: auto;">
              ${preferenceEntries
                .map(([key, pref]) => {
                  const mode = normalizeMode(pref.mode, pref.contextVersion);
                  const availableModes: AnswerPreferenceUiMode[] = ['auto', 'manual'];
                  return `
                  <div class="preference-item" style="background: var(--bg-subtle); border: 2px solid var(--border); border-radius: 12px; padding: 20px; margin-bottom: 20px;">
                    <div style="margin-bottom: 15px;">
                      <div style="font-weight: 600; font-size: 1.1em; color: #333; margin-bottom: 8px;">
                        ${options.escapeHtml(pref.questionText || text('preferencesQuestionFallback', 'Question'))}
                      </div>
                      <div style="font-size: 0.8em; color: #999; margin-bottom: 12px;">
                        ${format('preferencesLastAnswered', 'Last answered: {date}', { date: pref.timestamp ? formatDate(new Date(pref.timestamp)) : text('preferencesUnavailable', 'N/A') })}
                      </div>
                    </div>
                    <div style="margin-bottom: 15px;">
                      <label style="display: block; font-size: 0.9em; font-weight: 600; color: #666; margin-bottom: 8px;">
                        ${text('preferencesYourAnswer', 'Your Answer:')}
                      </label>
                      ${
                        pref.allAnswers && pref.allAnswers.length > 0
                          ? `<select
                        class="answer-select"
                        data-pref-key="${key}"
                        style="width: 100%; padding: 10px; border: 2px solid var(--border); border-radius: 8px; font-size: 1em; background: var(--surface); cursor: pointer;"
                      >
                        ${pref.allAnswers
                          .map(
                            (ans: any) => `
                            <option value="${ans.id}" ${ans.id === pref.answerId ? 'selected' : ''}>
                              ${options.escapeHtml(ans.text)}
                            </option>
                          `,
                          )
                          .join('')}
                      </select>`
                          : `<div style="width: 100%; padding: 10px; border: 2px solid var(--border); border-radius: 8px; font-size: 1em; background: var(--bg-muted); color: #666;">
                        ${options.escapeHtml(pref.answerText)}
                        <div style="font-size: 0.75em; margin-top: 4px; color: #999;">
                          ${text('preferencesOptionsUnavailable', '(Other options not available - answer this question again to enable editing)')}
                        </div>
                      </div>`
                      }
                    </div>
                    <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 15px;">
                      <div>
                        <label style="font-size: 0.9em; font-weight: 600; color: #666;">
                          ${text('preferencesMode', 'Mode:')}
                        </label>
                        <div style="font-size: 0.85em; color: #999; margin-top: 4px;">
                          ${text('preferencesModeHelp', 'Auto uses the single scope selected in Settings. Manual asks you each time.')}
                        </div>
                      </div>
                      <select class="mode-select" data-pref-key="${key}" style="max-width: 220px; padding: 9px; border: 2px solid var(--border); border-radius: 8px; background: var(--surface);">
                        ${availableModes
                          .map((choice) => `<option value="${choice}" ${choice === mode ? 'selected' : ''}>${modeLabel(choice)}</option>`)
                          .join('')}
                      </select>
                    </div>
                    <div style="display: flex; justify-content: space-between; align-items: center;">
                      <div class="mode-badge-${key}" data-mode="${mode}" style="font-size: 0.85em; padding: 6px 12px; border-radius: 6px; font-weight: 600; ${modeTone(mode)}">
                        ${modeLabel(mode)}
                      </div>
                      <button
                        class="delete-pref-btn"
                        data-pref-key="${key}"
                        style="background: var(--danger); color: white; border: none; border-radius: 6px; padding: 8px 16px; cursor: pointer; font-size: 0.85em; font-weight: 600;"
                      >
                        🗑️ ${text('preferencesDelete', 'Delete')}
                      </button>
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

    modal.querySelectorAll('.mode-select').forEach((select) => {
      select.addEventListener('change', (event) => {
        const target = event.currentTarget as HTMLSelectElement;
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
