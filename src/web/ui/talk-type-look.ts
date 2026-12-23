import { escapeHtml } from './ui-formatters';

/**
 * How each Talk type looks, the same everywhere (owner 2026-12-23: icons alone had to be learned).
 * Shape first, color second, and the type in words:
 *   tag     small one-piece pill
 *   pair    pill of two halves in a double border
 *   flow    card with a strip of steps on a line
 *   survey  ruled paper with a strip of bars
 *   route   the largest card, with a strip that branches
 * The looks are in `main.css` ("Talk types"), on `talk-type-<type>` and `talk-type-pair`.
 */
export function talkTypeWordHtml(type: string, label: string): string {
  const known = ['tag', 'flow', 'survey', 'route'].includes(type) ? type : 'flow';
  return `<span class="talk-type-word is-${known}" data-testid="talk-type-word">${escapeHtml(label)}</span>`;
}
