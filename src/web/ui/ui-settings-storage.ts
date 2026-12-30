import { computeTalkIdFromTalkData } from '../../shared/cid';
import type { UiLanguage } from './ui-translations';
import { chatbotTemplatesView } from '../services/core-views';
import { settingsStorage } from '../services/core-storage';
import { canSaveAutomaticTemplate, containsManualTemplateAnswer } from '../../shared/answer-reuse-policy';

export type ChatbotTemplate = {
  answers: any[];
  talkData: any;
};

const MATCH_COLLECTION_ENABLED_KEY = 'iinpublic_match_collection_enabled_v1';

/**
 * Nearby match collection is an ambient behavior, not a mode people have to start from the
 * Chatrooms page. It is on for new devices; Settings holds the one explicit opt-out.
 */
export function getMatchCollectionEnabled(): boolean {
  return settingsStorage.getItem(MATCH_COLLECTION_ENABLED_KEY) !== 'false';
}

export function setMatchCollectionEnabled(enabled: boolean): void {
  settingsStorage.setItem(MATCH_COLLECTION_ENABLED_KEY, String(enabled));
}

export function getChatbotEnabled(): boolean {
  const value = settingsStorage.getItem('chatbotEnabled');
  return value === null || value === 'true';
}

export function setChatbotEnabled(enabled: boolean): void {
  settingsStorage.setItem('chatbotEnabled', String(enabled));
}

export type AutoAnswerScope = 'same-context' | 'whenever';

/** One device-wide rule for every answer marked Auto. Defaults to "Whenever offered". */
export function getAutoAnswerScope(): AutoAnswerScope {
  return settingsStorage.getItem('iinpublic_auto_answer_scope') === 'same-context'
    ? 'same-context'
    : 'whenever';
}

export function setAutoAnswerScope(scope: AutoAnswerScope): void {
  settingsStorage.setItem('iinpublic_auto_answer_scope', scope);
}

export function getAutoAnswerPreferenceMode(): 'auto' | 'whenever' {
  return getAutoAnswerScope() === 'whenever' ? 'whenever' : 'auto';
}

/**
 * docs/TODO.md §BB: one-time opt-in consent to let the chatbot auto-resolve a `location`
 * builtIn question using this device's own blurred location — opt-IN (default false), unlike
 * `chatbotEnabled`'s opt-out default, since this specifically governs an automated decision
 * driven by location data. Precise location sharing is a separate, unrelated, still-manual-only
 * feature untouched by this flag.
 */
export function getLocationAutoMatchConsent(): boolean {
  return settingsStorage.getItem('locationAutoMatchConsent') === 'true';
}

export function setLocationAutoMatchConsent(consent: boolean): void {
  settingsStorage.setItem('locationAutoMatchConsent', String(consent));
}

const WHEREABOUTS_TRACKING_KEY = 'iinpublic_whereabouts_tracking_v1';

/** On until switched off (owner, 2026-12-23). Kept on this device only; without location permission there is nothing to record. */
export function getWhereaboutsTrackingEnabled(): boolean {
  return settingsStorage.getItem(WHEREABOUTS_TRACKING_KEY) !== 'false';
}

export function setWhereaboutsTrackingEnabled(enabled: boolean): void {
  settingsStorage.setItem(WHEREABOUTS_TRACKING_KEY, String(enabled));
}

const CLOSED_LOCATION_KEY = 'iinpublic_closed_location_v1';

/** Off until switched on (owner, 2026-12-26): with the app closed nothing asks where the phone is. */
export function getClosedLocationEnabled(): boolean {
  return settingsStorage.getItem(CLOSED_LOCATION_KEY) === 'true';
}

export function setClosedLocationEnabled(enabled: boolean): void {
  settingsStorage.setItem(CLOSED_LOCATION_KEY, String(enabled));
}

export function getUiLanguagePreference(defaultLanguage: UiLanguage = 'en'): UiLanguage {
  const stored = String(settingsStorage.getItem('iinpublic_ui_language') || '').toLowerCase();
  if (stored === 'en' || stored === 'zh') return stored;
  settingsStorage.setItem('iinpublic_ui_language', defaultLanguage);
  return defaultLanguage;
}

export function setUiLanguagePreference(language: UiLanguage): void {
  settingsStorage.setItem('iinpublic_ui_language', language);
}

export type ColorScheme = 'goldenHour' | 'plainWhite' | 'tropicalForest' | 'snowMountain' | 'beachSunset';
export const COLOR_SCHEMES: ColorScheme[] = ['goldenHour', 'plainWhite', 'tropicalForest', 'snowMountain', 'beachSunset'];
const DEFAULT_COLOR_SCHEME: ColorScheme = 'goldenHour';

export function getColorSchemePreference(): ColorScheme {
  const stored = settingsStorage.getItem('iinpublic_color_scheme');
  return (COLOR_SCHEMES as string[]).includes(stored || '')
    ? (stored as ColorScheme)
    : DEFAULT_COLOR_SCHEME;
}

/**
 * Persists the choice and applies it immediately (sets the same [data-color-scheme]
 * attribute on <html> that index.html's inline boot script reads on the next load —
 * this call handles the *current* session, the boot script handles the next reload).
 */
export function setColorSchemePreference(scheme: ColorScheme): void {
  settingsStorage.setItem('iinpublic_color_scheme', scheme);
  document.documentElement.setAttribute('data-color-scheme', scheme);
}

/** Color: titles, matches and links in color. Classic: black text, white at night (owner, 2026-12-25). */
export type TextColor = 'color' | 'classic';
export const TEXT_COLORS: TextColor[] = ['color', 'classic'];

export function getTextColorPreference(): TextColor {
  return settingsStorage.getItem('iinpublic_text_color') === 'classic' ? 'classic' : 'color';
}

/** Like the color scheme: this call is for now, startup-head.js for the next start. */
export function setTextColorPreference(value: TextColor): void {
  settingsStorage.setItem('iinpublic_text_color', value);
  document.documentElement.setAttribute('data-text-color', value);
}

/**
 * docs/TODO.md §V — when a content edit mints a new talk, the predecessor is deleted by
 * default; advanced users can flip this to keep it (disabled) instead. Default false
 * (delete) matches the owner's 2026-08-01 decision.
 */
export function getKeepOldTalkOnEdit(): boolean {
  return settingsStorage.getItem('keepOldTalkOnEdit') === 'true';
}

export function setKeepOldTalkOnEdit(enabled: boolean): void {
  settingsStorage.setItem('keepOldTalkOnEdit', String(enabled));
}

/** Device-local flag: has this browser/device ever finished (or skipped) the first-run walkthrough? */
export function getHasSeenWalkthrough(): boolean {
  return settingsStorage.getItem('iinpublic_walkthrough_seen') === 'true';
}

export function setHasSeenWalkthrough(seen: boolean): void {
  settingsStorage.setItem('iinpublic_walkthrough_seen', String(seen));
}

/**
 * Versioned device-local gate for the actionable first-run guide. The legacy walkthrough
 * flag counts as seen so an existing installation is never surprised by a new automatic modal.
 */
export function getHasSeenActionableGuide(): boolean {
  return settingsStorage.getItem('iinpublic_actionable_guide_seen_v1') === 'true'
    || getHasSeenWalkthrough();
}

export function setHasSeenActionableGuide(seen: boolean): void {
  settingsStorage.setItem('iinpublic_actionable_guide_seen_v1', String(seen));
}

export function getChatbotTemplate(talkId: string): ChatbotTemplate | null {
  const template = chatbotTemplatesView.get(talkId);
  return template && !containsManualTemplateAnswer(template.answers) ? template : null;
}

/** Every template, by Talk id (the native background sync takes them all). */
export function getChatbotTemplates(): Record<string, ChatbotTemplate> {
  return Object.fromEntries(Object.entries(chatbotTemplatesView.all())
    .filter(([, template]) => template && !containsManualTemplateAnswer(template.answers)));
}

export function saveChatbotTemplate(talkId: string, data: ChatbotTemplate): void {
  if (!canSaveAutomaticTemplate(data.answers)) return;
  // Kept in the device core (OPEN-91 P3); also under the Talk's content id, which a re-broadcast keeps.
  const contentId = computeTalkIdFromTalkData(data.talkData);
  chatbotTemplatesView.set({ [talkId]: data, ...(contentId && contentId !== talkId ? { [contentId]: data } : {}) });
}

/**
 * Discovery provider switches (Android app): Internet (cellular), LAN, Wi-Fi Direct, Bluetooth.
 * All default ON; turning one off takes effect immediately (`iinpublic-nearby-settings-changed`,
 * handled in app.ts). See `src/shared/nearby-discovery-policy.ts`.
 */
export const NEARBY_SETTINGS_EVENT = 'iinpublic-nearby-settings-changed';

export type NearbyProviderSetting = 'cellular' | 'lan' | 'wifi-direct' | 'bluetooth';

const NEARBY_PROVIDER_KEYS: Record<NearbyProviderSetting, string> = {
  cellular: 'iinpublic_nearby_cellular',
  lan: 'iinpublic_nearby_lan',
  'wifi-direct': 'iinpublic_nearby_wifi_direct',
  bluetooth: 'iinpublic_nearby_bluetooth',
};

export function getNearbyProviderEnabled(kind: NearbyProviderSetting): boolean {
  try { return settingsStorage.getItem(NEARBY_PROVIDER_KEYS[kind]) !== '0'; } catch { return true; }
}

export function getNearbyWifiDirectEnabled(): boolean {
  return getNearbyProviderEnabled('wifi-direct');
}

export function getNearbyBluetoothEnabled(): boolean {
  return getNearbyProviderEnabled('bluetooth');
}

export function setNearbySetting(kind: NearbyProviderSetting, enabled: boolean): void {
  try {
    settingsStorage.setItem(NEARBY_PROVIDER_KEYS[kind], enabled ? '1' : '0');
  } catch { /* storage blocked: the switch applies to this session only */ }
  window.dispatchEvent(new CustomEvent(NEARBY_SETTINGS_EVENT));
}
