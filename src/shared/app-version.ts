import { compareVersions } from './semver-compare';

/**
 * This build's version, the same in the browser, in the phone's node and on the hub. Written from
 * package.json by scripts/sync-app-version.mjs (`npm version`, checked by `npm run version:check`).
 */
export const APP_VERSION = '1.0.534';

/**
 * Apps older than this are not talked to: no direct connection, no Talks, not on the Nearby list
 * (owner, 2026-12-29). Raise it when a change makes older apps misunderstand newer ones.
 */
export const MIN_PEER_APP_VERSION = '1.0.500';

/** A plain `1.2.3`; anything else ('web', missing) says nothing about the app's age. */
export function isComparableVersion(version: unknown): version is string {
  return typeof version === 'string' && version.length <= 32 && /^\d+(\.\d+)*$/.test(version.trim());
}

/** Whether to talk to an app that says it is `version`. An app that does not say so is an old one. */
export function isAcceptedPeerVersion(version: unknown): version is string {
  return isComparableVersion(version) && compareVersions(version, MIN_PEER_APP_VERSION) >= 0;
}
