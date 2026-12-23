import { escapeHtml } from './ui-formatters';
import { talkTypeWordHtml } from './talk-type-look';
import { TALK_TEMPLATES } from './talk-templates';
import type { UiLanguage, UiTranslationKey } from './ui-translations';
import { activateModalAccessibility } from './modal-accessibility';

export type TalkTemplatePickerDeps = {
  t: (key: UiTranslationKey) => string;
  language: UiLanguage;
  /** Opens the talk editor, optionally pre-built from the chosen template ("Start from scratch" passes undefined). */
  openEditor: (existingTalk?: any, fromTemplate?: boolean) => void;
};

/** "+ Create Talk" entry point: pick a built-in template or start from scratch. */
export function showTalkTemplatePicker(deps: TalkTemplatePickerDeps): void {
  const { t, openEditor, language } = deps;
  const typeLabel = { tag: 'talkTemplateTypeTag', flow: 'talkTemplateTypeFlow', survey: 'talkTemplateTypeSurvey', route: 'talkTemplateTypeRoute' } as const;
  document.getElementById('talk-template-picker-modal')?.remove();
  const modal = document.createElement('div');
  modal.id = 'talk-template-picker-modal';
  modal.className = 'modal-overlay';
  const templateRows = TALK_TEMPLATES.map(
    (template) => `
    <button type="button" class="chatroom-item talk-template-row talk-type-${template.type}" data-testid="talk-template-${template.id}" data-template-id="${template.id}" data-search="${escapeHtml(`${t(template.labelKey)} ${t(template.descKey)} ${t(typeLabel[template.type])} ${template.type} ${template.category}`.toLocaleLowerCase())}" style="width:100%;text-align:left;">
      <div class="chatroom-icon">${template.icon}</div>
      <div class="chatroom-info">
        <div class="chatroom-name">${escapeHtml(t(template.labelKey))}</div>
        <div class="chatroom-description">${escapeHtml(t(template.descKey))}</div>
        <div>${talkTypeWordHtml(template.type, t(typeLabel[template.type]))}</div>
      </div>
      <div class="chatroom-arrow">›</div>
    </button>
  `,
  ).join('');
  modal.innerHTML = `
    <div class="modal-content" role="dialog" aria-modal="true" aria-labelledby="talk-template-picker-title" style="max-width:440px;">
      <div class="modal-header">
        <h2 id="talk-template-picker-title" class="modal-title">${t('talkTemplatePickerTitle')}</h2>
        <button type="button" class="close-button" id="close-talk-template-picker" aria-label="${escapeHtml(t('close'))}">&times;</button>
      </div>
      <p style="padding:0 20px;margin:0 0 12px;color:var(--text-secondary);font-size:0.9em;">${escapeHtml(t('talkTemplatePickerSubtitle'))}</p>
      <div style="padding:0 20px 20px;">
        <label for="talk-template-search">${escapeHtml(t('talkTemplateSearch'))}</label>
        <input id="talk-template-search" data-testid="talk-template-search" type="search" class="form-input" autocomplete="off" style="margin-bottom:12px;">
        ${templateRows}
        <button type="button" class="chatroom-item talk-template-row" data-testid="talk-template-scratch" data-template-id="scratch" style="width:100%;text-align:left;">
          <div class="chatroom-icon">✏️</div>
          <div class="chatroom-info">
            <div class="chatroom-name">${escapeHtml(t('talkTemplateScratch'))}</div>
            <div class="chatroom-description">${escapeHtml(t('talkTemplateScratchDesc'))}</div>
          </div>
          <div class="chatroom-arrow">›</div>
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  let deactivate = () => {};
  const close = () => { deactivate(); modal.remove(); };
  deactivate = activateModalAccessibility(modal, { onEscape: close });
  const search = modal.querySelector<HTMLInputElement>('#talk-template-search')!;
  search.addEventListener('input', () => {
    const query = search.value.trim().toLocaleLowerCase();
    modal.querySelectorAll<HTMLElement>('.talk-template-row[data-search]').forEach((row) => {
      const hidden = !!query && !row.dataset.search?.includes(query);
      row.hidden = hidden;
      row.style.display = hidden ? 'none' : '';
    });
  });
  document.getElementById('close-talk-template-picker')?.addEventListener('click', close);
  modal.addEventListener('click', (event) => {
    if (event.target === modal) close();
  });
  modal.querySelectorAll<HTMLElement>('.talk-template-row').forEach((row) => {
    row.addEventListener('click', () => {
      const templateId = row.dataset.templateId || '';
      close();
      const template = TALK_TEMPLATES.find((t2) => t2.id === templateId);
      if (template) openEditor(template.build(language), true);
      else openEditor(undefined);
    });
  });
}
