/** @jest-environment jsdom */
import { execFileSync } from 'child_process';
import type { User } from '../../shared/types';
import { KEPT_APP_DATA, KEPT_IN_PLACE, KEPT_SETTINGS, keptUser, keptValues, staysAfterErase } from '../../web/services/kept-after-erase';

/**
 * "Erase my data, keep my ID" (FEAT-14) goes by a list of names that stay. Each name the app stores something
 * under is on that list or on this one: a new name needs a decision, and this test asks for it.
 */
const ERASED = [
  // Who I was with, what I said, where I was.
  'peerNameCache', 'blocksForHub', 'creatorReplyFilterState', 'localTalkExchanges', 'iinpublic_talk_groups_v1', 'iinpublic_list_pins_v1',
  'iinpublic_contacts_pruned_v1', 'iinpublic_contacts_tab_state', 'iinpublic_talks_tab_state', 'iinpublic_last_tab', 'iinpublic_last_chatroom',
  'iinpublic_active_exchange_room_v1', 'iinpublic_cached_location', 'iinpublic_map_view', 'iinpublic_travel_home', 'iinpublic_travel_mode',
  'iinpublic_travel_nearby_point', 'iinpublic_travel_room', 'iinpublic_talk_types_opened_v1', 'iinpublic_match_collection_sessions_v1',
  'iinpublic_ipfs_share_sent_ids', 'iinpublic_pinned_ipfs_attachments', 'iinpublic_unsettled_ipfs_cids', 'iinpublic_peer_epub_cache_v1',
  'iinpublic:conversation-read-cursors', 'iinpublic:talk-response-draft:', 'iinpublic_support_outbox_v1:', 'iinpublic_support_asker_v1:',
  'iinpublic_nearby_v3_attestation_v1', 'iinpublic_nearby_v3_groups_v1', 'iinpublic_nearby_v3_list_v1', 'iinpublic_nearby_v3_presence_v1',
  // My other devices: they would send it all back, so the links end.
  'iinpublic_linked_devices', 'iinpublic_local_device_metadata_v1', 'iinpublic_device_sync_outbox_v1_', 'iinpublic_device_sync_synced_messages_v1',
  'iinpublic_device_sync_v1', 'iinpublic_device_sync_v1_', 'iinpublic_identity_link_consumed_v1', 'iinpublic_identity_link_pending_outgoing_v1',
  'iinpublic_identity_link_pending_revocations_v1',
  // Of the moment, or made again when needed.
  'iinpublic_core_unsaved_', 'iinpublic_core_app_data_no_legacy_blob', 'iinpublic_core_settings_no_legacy_blob', 'iinpublic_exchanges_unsaved_v1',
  'iinpublic_safety_toast_t1_last_shown', 'iinpublic_safety_toast_t2_last_shown', 'iinpublic_techsupport_faq_entries_v1',
  'iinpublic_dismissed_app_download_banner', 'iinpublic_debug', 'iinpublic_stage_zero_boot',
  // Written again by the erase itself (`putInPage`).
  'iinpublic_user_id', 'iinpublic_cached_user_v1',
];
/** Names in signed texts and events, nothing stored. */
const NOT_STORED = /^iinpublic:(nearby-|protocol-|room-rendezvous|wifi-direct-room|htmlParsed)/;

const find = (pattern: string): string[] => execFileSync('grep', ['-rhoE', pattern, 'src/web', 'src/shared', 'src/core', '--include=*.ts'], { encoding: 'utf8' })
  .split('\n').filter(Boolean);

it('has a decision for every name something is stored under', () => {
  const names = new Set([
    ...find('[\'"`]iinpublic[_:][A-Za-z0-9_:.-]+').map((text) => text.slice(1)),
    ...find('(settingsStorage|appStorage)\\.(getItem|setItem)\\([\'"`][A-Za-z0-9_:-]+').map((text) => text.replace(/.*[('"`]/, '')),
  ].filter((name) => !NOT_STORED.test(name)));
  expect(names.size).toBeGreaterThan(60);
  const kept = [...KEPT_SETTINGS, ...KEPT_APP_DATA, ...KEPT_IN_PLACE] as string[];
  expect([...names].filter((name) => !kept.includes(name) && !ERASED.includes(name))).toEqual([]);
  expect(ERASED.filter((name) => staysAfterErase(name, kept))).toEqual([]);
});

it('keeps only the listed values, and of the starter Talks only that they were made', () => {
  expect(keptValues({
    iinpublic_ui_language: 'zh', iinpublic_map_view: 'a picture of where I was',
    'iinpublic_starter_talks_v1:me': '{"seeded":true,"talkIds":["t1"],"unfinished":true}',
    'iinpublic_support_notifications_muted:me': '1', something_new: 'x',
  }, KEPT_SETTINGS)).toEqual({
    iinpublic_ui_language: 'zh', 'iinpublic_starter_talks_v1:me': '{"seeded":true,"talkIds":[]}', 'iinpublic_support_notifications_muted:me': '1',
  });
});

it('leaves me who I am, without answers, tags and contacts, and whom I blocked stays blocked and named', () => {
  const added = new Date('2026-12-01T00:00:00Z');
  const me = {
    id: 'me', stageName: 'Ann', headshot: 'data:image/png;base64,x', languages: ['en', 'zh'], ageVerified: true, talkFilters: { muted: true },
    profile: [{ id: 'q', question: 'Tea?', answer: 'Yes' }], interests: [{ id: 'tea' }],
    blockedUserIds: ['known', 'seen', 'nameless'], receivedBlockSignals: { x: ['1'] }, sharedBlockSignals: { x: {} },
    knownPeople: [
      { userId: 'friend', labels: ['friend'], nickname: 'Bo', addedAt: added },
      { userId: 'known', labels: ['coworker'], nickname: 'Loud', notes: 'private', rating: 1, identityPub: 'pk', addedAt: added },
    ],
  } as unknown as User;
  const after = keptUser(me, (userId) => (userId === 'seen' ? 'Stranger 7' : undefined));
  expect(after).toMatchObject({ id: 'me', stageName: 'Ann', headshot: me.headshot, languages: ['en', 'zh'], ageVerified: true, talkFilters: { muted: true }, profile: [], interests: [], receivedBlockSignals: {}, sharedBlockSignals: {} });
  expect(after.blockedUserIds).toEqual(['known', 'seen', 'nameless']);
  expect(after.knownPeople).toEqual([
    { userId: 'known', labels: ['acquaintance'], nickname: 'Loud', identityPub: 'pk', addedAt: added },
    { userId: 'seen', labels: ['acquaintance'], nickname: 'Stranger 7', addedAt: expect.any(Date) },
    { userId: 'nameless', labels: ['acquaintance'], addedAt: expect.any(Date) },
  ]);
});
