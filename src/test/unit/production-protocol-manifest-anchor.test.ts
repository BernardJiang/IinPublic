/** A TechSupport key rotation must leave the manifest chain's starting keys alone (1.0.386). */
jest.mock('../../shared/techsupport-trust-anchors.json', () => {
  const original = jest.requireActual('../../shared/techsupport-trust-anchors.json');
  const next = { current: 'rotated.key', trusted: ['rotated.key'] };
  return { ...original, dm: next, announcement: next, recovery: next };
});

import { currentTechSupportAnnouncementPub } from '../../shared/techsupport';
import { verifyProtocolManifestChain } from '../../shared/protocol-manifest';
import {
  BUNDLED_PROTOCOL_MANIFEST_HISTORY,
  PRODUCTION_PROTOCOL_MANIFEST_ANCHOR,
  PRODUCTION_PROTOCOL_MANIFEST_RUNTIME,
} from '../../shared/production-protocol-manifest';

it('still accepts the bundled manifests after the TechSupport keys were rotated', async () => {
  expect(currentTechSupportAnnouncementPub()).toBe('rotated.key');
  const result = await verifyProtocolManifestChain({
    state: PRODUCTION_PROTOCOL_MANIFEST_ANCHOR,
    manifests: [...BUNDLED_PROTOCOL_MANIFEST_HISTORY],
    runtimePolicy: PRODUCTION_PROTOCOL_MANIFEST_RUNTIME,
    now: new Date('2026-12-22T00:00:00Z'),
  });
  expect(result.ok).toBe(true);
});
