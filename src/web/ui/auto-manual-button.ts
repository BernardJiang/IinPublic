import { escapeHtml } from './ui-formatters';

/**
 * One button of two halves, wherever an answer is chosen together with how it is kept (UI-16, owner
 * 2026-12-23): the left half is green, "Auto" (the chatbot gives this answer again next time), the
 * right half yellow, "Manual" (only this once). One tap on a half answers. The halves carry an icon
 * and the word, so they do not depend on color; the chosen half has a frame and a check mark.
 * Each half is a native radio button lying over its colored half.
 */
export type AutoManualButton = {
  /** Radio group: the halves of one question's answers share it. */
  name: string;
  /** What is being answered, for screen readers ("Yes: Auto"). */
  label: string;
  auto: { value: string; attributes: Record<string, string> };
  manual: { value: string; attributes: Record<string, string> };
  chosen?: 'auto' | 'manual' | undefined;
  inputClass: string;
  words: { auto: string; manual: string };
};

function halfHtml(button: AutoManualButton, half: 'auto' | 'manual'): string {
  const { value, attributes } = button[half];
  const data = Object.entries(attributes).map(([name, content]) => ` data-${name}="${escapeHtml(content)}"`).join('');
  const label = `${button.label}: ${button.words[half]}`;
  return `<label class="auto-manual-half is-${half}"><input type="radio" name="${escapeHtml(button.name)}" value="${escapeHtml(value)}" class="${button.inputClass}" aria-label="${escapeHtml(label)}"${data}${button.chosen === half ? ' checked' : ''}><span class="auto-manual-face"><span class="auto-manual-icon" aria-hidden="true">${half === 'auto' ? '🤖' : '✋'}</span><span class="auto-manual-word">${escapeHtml(button.words[half])}</span></span></label>`;
}

export function autoManualButtonHtml(button: AutoManualButton): string {
  return `<span class="auto-manual" data-testid="auto-manual">${halfHtml(button, 'auto')}${halfHtml(button, 'manual')}</span>`;
}
