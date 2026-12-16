/**
 * Contacts rows carry no buttons: a long-press selects a row, and the AppBar's 📌 Pin acts on it (`list-row-selection.ts`). Created once; actions use the
 * latest render's callbacks.
 */
import { toggleListItemPin } from './list-pins';
import { createRowSelection, type RowSelection } from './list-row-selection';

export type ContactsRowSelectionDeps = {
  rerender: () => void;
};

let selection: RowSelection | null = null;
let latest: ContactsRowSelectionDeps | null = null;

export function contactsRowSelection(deps: ContactsRowSelectionDeps): RowSelection {
  latest = deps;
  selection ??= createRowSelection({
    list: '#contacts-list',
    row: '.contact-item[data-contact-user-id]',
    key: (row) => row.dataset.contactUserId || '',
    actions: [
      {
        buttonId: 'contacts-pin-btn',
        applies: (row) => !!row.dataset.contactUserId && row.dataset.supportContact !== 'true',
        run: (row) => {
          toggleListItemPin('contacts', row.dataset.contactUserId!);
          latest?.rerender();
        },
      },
    ],
  });
  return selection;
}
