/**
 * The first row of a person page: picture, what they are to me, how alike we are. It is one tap
 * target, for Relationship & Credit (owner, 2026-12-25: no buttons in the middle of the page).
 */
import type { KnownPerson } from '../../shared/types';
import { avatarMarksHtml } from './avatar-marks';
import { avatarInnerHtml, nameInitial } from './profile-avatar';
import { escapeHtml } from './ui-formatters';
import type { UiTranslationKey } from './ui-translations';

export type PersonHeadInput = {
  userId: string;
  name: string;
  /** "Friends", "No relationship set"; for TechSupport what the row opens. */
  relation: string;
  known?: KnownPerson | undefined;
  blockedByMe: boolean;
  opens: string;
  text: (key: UiTranslationKey) => string;
};

export function personHeadElement(input: PersonHeadInput, open: () => void): HTMLElement {
  const row = document.createElement('button');
  row.type = 'button';
  row.id = 'contact-edit-relationship-btn';
  row.className = 'person-head contact-context-summary';
  row.dataset.testid = 'contact-edit-relationship-btn';
  row.title = input.opens;
  const notes = String(input.known?.notes || '').trim();
  row.innerHTML = `
    <span class="chatroom-member-avatar-wrap"><span class="user-avatar is-other" id="peer-avatar">${avatarInnerHtml(undefined, nameInitial(input.name), escapeHtml)}</span>${avatarMarksHtml(input.userId, input.text)}</span>
    <span class="person-head-lines">
      <span class="person-head-relation contact-context-relationship one-line">${escapeHtml(input.relation)}</span>
      <span class="person-head-alike" id="peer-alike" hidden></span>
      ${notes ? `<span class="person-head-note contact-context-notes">${escapeHtml(notes)}</span>` : ''}
      ${input.blockedByMe ? `<span class="person-head-note contact-context-block-status">${escapeHtml(input.text('contactBlockedByMe'))}</span>` : ''}
    </span>
    <span class="person-head-go" aria-hidden="true">›</span>`;
  row.addEventListener('click', open);
  return row;
}

/** The picture and "67% alike": my own tags know the second, their profile brings the first. */
export function fillPersonHead(input: { name: string; headshot?: string; alike: number | null; text: (key: UiTranslationKey) => string }): void {
  const avatar = document.getElementById('peer-avatar');
  if (avatar && (input.headshot || !avatar.querySelector('img'))) {
    avatar.innerHTML = avatarInnerHtml(input.headshot, nameInitial(input.name), escapeHtml);
  }
  const alike = document.getElementById('peer-alike');
  if (!alike) return;
  alike.hidden = input.alike === null;
  alike.textContent = input.alike === null ? '' : input.text('contactsAlike').replace('{percent}', String(input.alike));
}
