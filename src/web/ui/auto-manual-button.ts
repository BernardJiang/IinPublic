import { escapeHtml } from './ui-formatters';

/**
 * One button of two halves, wherever an answer is chosen together with how it is kept (UI-16, owner
 * 2026-12-23). The answer itself stands in the button, in one color across both halves; what is
 * around it tells the halves apart: green, a solid line and 🤖 on the left (Auto: the chatbot gives
 * this answer again next time), yellow, a dashed line and ✋ on the right (Manual: only this once).
 * The chosen half has a stronger color and a frame; no check mark, which reads as "matched".
 * Without `text` it is the small button beside an answer shown elsewhere (My Answers).
 * Each half is a native radio button lying over its half.
 */
export type AutoManualButton = {
  /** Radio group: the halves of one question's answers share it. */
  name: string;
  /** What is being answered, for screen readers ("Yes: Auto"). */
  label: string;
  /** The answer, written across the button. */
  text?: string;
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
  return `<label class="auto-manual-half is-${half}" title="${escapeHtml(button.words[half])}"><input type="radio" name="${escapeHtml(button.name)}" value="${escapeHtml(value)}" class="${button.inputClass}" aria-label="${escapeHtml(label)}"${data}${button.chosen === half ? ' checked' : ''}><span class="auto-manual-face" aria-hidden="true"><span class="auto-manual-icon">${half === 'auto' ? '🤖' : '✋'}</span></span></label>`;
}

export function autoManualButtonHtml(button: AutoManualButton): string {
  const text = button.text === undefined ? '' : `<span class="auto-manual-text" aria-hidden="true">${escapeHtml(button.text)}</span>`;
  return `<span class="auto-manual${text ? ' has-text' : ''}" data-testid="auto-manual">${halfHtml(button, 'auto')}${halfHtml(button, 'manual')}${text}</span>`;
}
