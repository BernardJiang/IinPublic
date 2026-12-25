import type { HandoffCategory } from '../../shared/device-handoff';
import type { DeviceSyncCategory } from '../../shared/device-sync-contract';
import type { UiTranslationKey } from './ui-translations';

type DataKind = HandoffCategory | DeviceSyncCategory;

/** The app's own words for what is copied between my devices; the menu's word where it has one. */
const WORDS: Record<DataKind, [UiTranslationKey, string]> = {
  profile: ['profile', 'Profile'],
  profileAndQa: ['profile', 'Profile'],
  contacts: ['navContacts', 'Contacts'],
  talkFilters: ['settingsContentFilters', 'Content Filters'],
  answerPreferences: ['preferencesAnswersTitle', 'My Answers'],
  answerMemory: ['preferencesAnswersTitle', 'My Answers'],
  myTalks: ['navTalks', 'Talks'],
  talks: ['navTalks', 'Talks'],
  conversations: ['dataKindMessages', 'Messages'],
  messages: ['dataKindMessages', 'Messages'],
  attachments: ['dataKindAttachments', 'Photos and files'],
  blocks: ['dataKindBlocks', 'Blocked people'],
  preferences: ['navSettings', 'Settings'],
  identityEvents: ['identityDevicesTitle', 'Identity & devices'],
  syncTombstones: ['dataKindDeleted', 'Deleted items'],
};

export function dataKindWord(kind: DataKind, text: (key: UiTranslationKey, fallback?: string) => string): string {
  const [key, fallback] = WORDS[kind];
  return text(key, fallback);
}
