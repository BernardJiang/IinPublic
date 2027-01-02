import type express from 'express';
import { CONFIG } from '../../shared/config';
import { nearbyV3ConfigFromManifest, type NearbyV3Config } from '../../shared/nearby-v3-config';
import { BUNDLED_PROTOCOL_MANIFEST_HISTORY } from '../../shared/production-protocol-manifest';
import { parseMapBounds } from '../../shared/map-dots';
import { parseNearbyRankKey } from '../../shared/nearby-v3-ranking';
import { isPublicLocation } from '../../shared/public-location';
import { NEARBY_KNOCK_CHANNEL } from '../../shared/nearby-v3-knock';
import type { HubLine } from '../../node-app/hub-line';
import { NearbyPresenceConflictError, NearbyV3Hub } from '../services/nearby-v3-hub';
import type { NearbyAttestor } from '../services/nearby-attestor';
import { sendPackedJson } from '../middleware/packed-json';
import { NEARBY_KNOCK_MAX_WAIT_MS, type NearbyKnockMailbox } from '../services/nearby-knock-mailbox';

/**
 * Nearby v3 hub endpoints (§3.7): card heartbeats, a newcomer's introductions, statistics, and the
 * knock mailbox.
 * A phone's embedded node has no hub state of its own and forwards these to the hub (`relay`).
 */
export function hubNearbyV3Config(): NearbyV3Config {
  const latest = BUNDLED_PROTOCOL_MANIFEST_HISTORY.at(-1)?.body;
  return nearbyV3ConfigFromManifest({
    // CONFIG.CHATROOM_MAX_CAPACITY is the manifest's C, or an E2E/local override.
    chatroomCapacity: CONFIG.CHATROOM_MAX_CAPACITY,
    ...(latest?.extensions ? { extensions: latest.extensions } : {}),
  });
}

/** Most ids one online query may ask about. */
export const NEARBY_ONLINE_MAX_IDS = 500;
/** Most keys one `/alive` call may ask about: a full list at the largest manifest C. */
export const NEARBY_ALIVE_MAX_PUBS = 10_000;

export function registerNearbyV3Routes(
  app: express.Application,
  deps: {
    hub: NearbyV3Hub;
    knocks: NearbyKnockMailbox;
    /** Signs the daily beacon and each key's first-seen day (§3.7 "Ranking"). */
    attestor?: () => NearbyAttestor;
    /** A phone's open line to the hub, which may bring the contact requests too. */
    line?: Pick<HubLine, 'listen'>;
    /** Forwards to the hub; returns false when this server is the hub. */
    relay: (res: express.Response, path: string, method: 'GET' | 'POST', body?: unknown, timeoutMs?: number) => Promise<boolean>;
  },
): void {
  const { hub, knocks, relay, line } = deps;
  // Created on first use: a phone's embedded node forwards these to the hub and never needs one.
  const attestor = deps.attestor;

  if (process.env.NODE_ENV !== 'production' && process.env.E2E_GUN_MEMORY_ONLY === '1'
    && process.env.E2E_NEARBY_LEASE_CONTROL === '1') {
    app.post('/api/test/nearby/v3/shorten-lease', (req, res) => {
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')) {
        return void res.sendStatus(403);
      }
      const { userId } = req.body ?? {};
      if (typeof userId !== 'string' || !userId || userId.length > 256) return void res.sendStatus(400);
      res.sendStatus(hub.shortenLeaseForTest(userId) ? 204 : 404);
    });
  }

  // Today's beacon and the key that signs it; also in every heartbeat answer.
  app.get('/api/nearby/v3/beacon', async (_req, res) => {
    if (await relay(res, '/api/nearby/v3/beacon', 'GET')) return;
    if (!attestor) {
      res.json({ beacon: null, attestor: null });
      return;
    }
    res.json({ beacon: await attestor().beacon(), attestor: attestor().key });
  });

  app.post('/api/nearby/v3/knocks', async (req, res) => {
    if (await relay(res, '/api/nearby/v3/knocks', 'POST', req.body || {})) return;
    try {
      await knocks.post(req.body?.knock);
      res.json({ accepted: true });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  // A long poll: answers as soon as a knock for this channel arrives, or empty after `waitMs`.
  app.get('/api/nearby/v3/knocks/:channel', async (req, res) => {
    const channel = String(req.params.channel || '');
    if (!NEARBY_KNOCK_CHANNEL.test(channel)) {
      res.status(400).json({ error: 'channel must be a knock channel' });
      return;
    }
    const cursor = Math.max(0, Math.floor(Number(req.query.after) || 0));
    const waitMs = Math.max(0, Math.min(NEARBY_KNOCK_MAX_WAIT_MS, Math.floor(Number(req.query.waitMs) || 0)));
    const path = `/api/nearby/v3/knocks/${channel}?after=${cursor}&waitMs=${waitMs}`;
    if (!line?.listen(channel) && await relay(res, path, 'GET', undefined, waitMs + 5_000)) return;
    res.json(await knocks.read(channel, cursor, waitMs));
  });

  app.post('/api/nearby/v3/card', async (req, res) => {
    if (await relay(res, '/api/nearby/v3/card', 'POST', req.body || {})) return;
    try {
      const capacity = Number(req.body?.capacity);
      const result = await hub.heartbeat(req.body?.card, new Date(), Number.isSafeInteger(capacity) ? capacity : undefined);
      if (!attestor) {
        res.json(result);
        return;
      }
      const signer = attestor();
      const [beacon, age] = await Promise.all([signer.beacon(), signer.ageProof(String(req.body.card.pub))]);
      res.json({ ...result, beacon, age, attestor: signer.key });
    } catch (error) {
      if (error instanceof NearbyPresenceConflictError) {
        res.status(error.status).json({
          error: error.message,
          acceptedRevision: error.acceptedRevision,
          countRevision: error.countRevision,
          acceptedScope: error.acceptedScope,
          acceptedPoint: error.acceptedPoint,
        });
        return;
      }
      res.status(400).json({ error: (error as Error).message });
    }
  });

  app.post('/api/nearby/v3/leave', async (req, res) => {
    if (await relay(res, '/api/nearby/v3/leave', 'POST', req.body || {})) return;
    try {
      res.json(await hub.leave(req.body?.card));
    } catch (error) {
      if (error instanceof NearbyPresenceConflictError) {
        res.status(error.status).json({
          error: error.message,
          acceptedRevision: error.acceptedRevision,
          countRevision: error.countRevision,
          acceptedScope: error.acceptedScope,
          acceptedPoint: error.acceptedPoint,
        });
        return;
      }
      res.status(400).json({ error: (error as Error).message });
    }
  });

  app.post('/api/nearby/v3/introductions', async (req, res) => {
    if (await relay(res, '/api/nearby/v3/introductions', 'POST', req.body || {})) return;
    const point = req.body?.point;
    const latitude = Number(point?.latitude);
    const longitude = Number(point?.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      res.status(400).json({ error: 'point.latitude and point.longitude are required' });
      return;
    }
    const scope = typeof req.body?.scope === 'string' ? req.body.scope : 'nearby';
    const excludePub = typeof req.body?.excludePub === 'string' ? req.body.excludePub : undefined;
    const beacon = typeof req.body?.beacon === 'string' ? req.body.beacon : undefined;
    const after = parseNearbyRankKey(req.body?.after);
    // A full public point carries the viewer's selected area size; a bare point falls back to 1 km.
    const area = isPublicLocation(point) ? point : { latitude, longitude };
    sendPackedJson(req, res, hub.introductions({
      point: area,
      scope,
      ...(excludePub ? { excludePub } : {}),
      ...(beacon ? { beacon } : {}),
      ...(after ? { after } : {}),
      ...(Number.isSafeInteger(Number(req.body?.capacity)) ? { capacity: Number(req.body.capacity) } : {}),
      ...(req.body?.have ? { have: req.body.have } : {}),
    }));
  });

  // Contacts' online dots (§3.7 "Contacts online"): which of these ids are online, at most 500.
  app.post('/api/nearby/v3/online', async (req, res) => {
    if (await relay(res, '/api/nearby/v3/online', 'POST', req.body || {})) return;
    const ids = req.body?.userIds;
    if (!Array.isArray(ids) || ids.length > NEARBY_ONLINE_MAX_IDS || !ids.every((id) => typeof id === 'string' && id.length <= 256)) {
      res.status(400).json({ error: `userIds must be at most ${NEARBY_ONLINE_MAX_IDS} strings` });
      return;
    }
    res.json({ online: hub.onlineUserIds(ids) });
  });

  // Which people on my list are live in my scope (§3.7 "Staying listed", OPEN-124): keys only.
  app.post('/api/nearby/v3/alive', async (req, res) => {
    if (await relay(res, '/api/nearby/v3/alive', 'POST', req.body || {})) return;
    const pubs = req.body?.pubs;
    const scope = req.body?.scope;
    if (!Array.isArray(pubs) || pubs.length > NEARBY_ALIVE_MAX_PUBS
      || !pubs.every((pub) => typeof pub === 'string' && pub.length <= 256)
      || typeof scope !== 'string' || scope.length > 256) {
      res.status(400).json({ error: `pubs must be at most ${NEARBY_ALIVE_MAX_PUBS} strings, with a scope` });
      return;
    }
    res.json({ alive: hub.alivePubs(pubs, scope) });
  });

  // Cities in which someone once appeared, while fewer than `C` people are online: squares only.
  app.get('/api/nearby/v3/visited', async (_req, res) => {
    if (await relay(res, '/api/nearby/v3/visited', 'GET')) return;
    res.json({ cities: hub.visitedCities() });
  });

  app.get('/api/nearby/v3/stats', async (req, res) => {
    const query = req.query as Record<string, unknown>;
    const bounds = parseMapBounds(query);
    const passthrough = bounds
      ? `?${new URLSearchParams(Object.entries(bounds).map(([key, value]) => [key, String(value)]))}`
      : '';
    if (await relay(res, `/api/nearby/v3/stats${passthrough}`, 'GET')) return;
    res.json(hub.stats(bounds ?? undefined));
  });
}
