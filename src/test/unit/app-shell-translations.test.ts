/**
 * @jest-environment jsdom
 */
import { applyAppShellTranslations, renderAppShell } from '../../web/ui/app-shell';
import { uiText, type UiTranslationKey } from '../../web/ui/ui-translations';

describe('app shell translations', () => {
  it('shows the Talks filter row (In / Out / Tag / Flow / Survey / Route) in Chinese', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const text = (key: UiTranslationKey) => uiText('zh', key);
    renderAppShell(container, { text, languageOptions: [] });
    applyAppShellTranslations(document, { text, languageOptions: [], languageLabel: (_code, fallback) => fallback });

    const labels = Array.from(document.querySelectorAll<HTMLElement>('.talks-primary-filters .talks-filter-label'))
      .map((label) => label.textContent);
    expect(labels).toEqual(['收到', '发出', '标签', '流程', '问卷', '路线']);
    // The checkboxes and counts the label sits beside are untouched.
    expect(document.getElementById('talks-filter-incoming')).not.toBeNull();
    expect(document.getElementById('talks-count-in')).not.toBeNull();
    container.remove();
  });

  it('re-labels the menu and the Talks filters when the language changes after start', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    renderAppShell(container, { text: (key: UiTranslationKey) => uiText('en', key), languageOptions: [] });
    const text = (key: UiTranslationKey) => uiText('zh', key);
    applyAppShellTranslations(document, { text, languageOptions: [], languageLabel: (_code, fallback) => fallback });

    const english = Array.from(document.querySelectorAll<HTMLElement>('#app-bar-actions .app-bar-action-btn'))
      .filter((button) => /[A-Za-z]{3,}/.test(button.querySelector('.app-bar-btn-label')?.textContent || ''));
    expect(english.map((button) => button.id)).toEqual([]);
    const options = Array.from(document.querySelectorAll('.talks-action-bar option')).map((option) => option.textContent || '');
    expect(options.filter((option) => /[A-Za-z]{3,}/.test(option))).toEqual([]);
    expect((document.getElementById('talks-filter-query') as HTMLInputElement).placeholder).toBe('搜索话题');
    container.remove();
  });
});
