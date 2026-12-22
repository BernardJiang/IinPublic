import {
  BASELINE_ROOM_PROTOCOL_CHECKPOINT,
} from './active-exchange-room';
import {
  createProtocolReleaseKey,
  type ProtocolManifestRuntimePolicy,
  type ProtocolManifestTrustState,
  type SignedProtocolManifest,
} from './protocol-manifest';
import bundledProtocolManifestHistory from './protocol-manifest-history.signed.json';

/**
 * The public keys the chain started from, written out: they are history and must not follow a
 * TechSupport key rotation, which would make every client reject the bundled manifests.
 */
const RELEASE_1_ANNOUNCEMENT_PUB = 'g35P25RL1NgXjTZz2KlV3OYUfUepP5C7y9N0_O1evdU.cw9XuawRa_d8eFiocWX8XR7FzuQoLMY0N7V3zOXCb2s';
const RELEASE_1_RECOVERY_PUB = 'IgR2RyMBPxKONffDvQT_EMPi2k77UEF8Nr-yzQPdvMQ.EtjJL3g78nzDa9TMQP4l2EREqRDLzEUcUzmn4V7YJ9Y';

/**
 * Historical release-1 trust root. Manifest-aware builds already shipped with the TechSupport
 * announcement public key in this checkpoint, so it cannot be replaced without stranding those
 * clients. The first bundled manifest uses that key exactly once to bridge into a dedicated,
 * one-time protocol-release key. Later manifests rotate only dedicated protocol-release keys.
 * The signing domain prevents an announcement signature from being replayed as a manifest.
 */
export const PRODUCTION_PROTOCOL_MANIFEST_ANCHOR: ProtocolManifestTrustState = Object.freeze({
  networkId: BASELINE_ROOM_PROTOCOL_CHECKPOINT.networkId,
  sequence: BASELINE_ROOM_PROTOCOL_CHECKPOINT.manifestSequence,
  manifestHash: BASELINE_ROOM_PROTOCOL_CHECKPOINT.manifestHash,
  nextReleaseKeys: [createProtocolReleaseKey(RELEASE_1_ANNOUNCEMENT_PUB)],
  recoveryPolicy: {
    threshold: 1,
    keys: [createProtocolReleaseKey(RELEASE_1_RECOVERY_PUB)],
  },
});

export const PRODUCTION_PROTOCOL_MANIFEST_RUNTIME: ProtocolManifestRuntimePolicy = Object.freeze({
  manifestEngineVersion: 1,
  roomProtocolVersion: 1,
  capabilities: Object.freeze([
    'manifest-relay-v1',
    'room-presence-v2',
    'room-scoped-discovery-v1',
    'sparse-room-mesh-v1',
  ]),
  supportedExtensions: Object.freeze([]),
  // Below 128, binary identity lanes exhaust the 24-level partition in a very dense place and leave
  // full groups that refuse joins (OPEN-69; docs/testing/nearby-capacity-experiment.md: C = 64
  // stranded 436 groups at a million people). A manifest outside these bounds is not adopted.
  minimumChatroomCapacity: 128,
  maximumChatroomCapacity: 10_000,
});

/**
 * Public signed history bundled into every distribution. The operator-only manifest tool appends
 * to the JSON artifact after verifying the entire chain from the historical anchor. Private keys
 * and passphrases remain in ignored offline vaults and must never be added here.
 */
export const BUNDLED_PROTOCOL_MANIFEST_HISTORY: readonly SignedProtocolManifest[] = Object.freeze(
  (process.env.IINPUBLIC_E2E_PROTOCOL_RELEASE1 === '1'
    ? []
    : bundledProtocolManifestHistory) as readonly SignedProtocolManifest[],
);
