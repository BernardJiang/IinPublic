import type express from 'express';
import type { QuestionAnswer, Tag } from '../../shared/types';
import type { UserService } from '../services/user-service';
import { ForeignUserKeysError, OlderOwnWordError } from '../services/own-word-book';
import type { EmbeddedHubRelayClientLike } from '../../node-app/embedded-hub-relay-client';
import { blockKey, type HubOutbox } from '../../node-app/hub-outbox';

/** A refusal as the hub gave it: the app signs again when there was a newer word already. */
function fromHub(error: unknown): Error | null {
  const { status, responseBody } = error as { status?: number; responseBody?: string };
  if (status !== 409 && status !== 401) return null;
  let newest: unknown;
  try { newest = (JSON.parse(responseBody ?? '') as { newest?: unknown }).newest; } catch { /* the status says enough */ }
  if (status === 409) return typeof newest === 'number' ? new OlderOwnWordError(newest) : new ForeignUserKeysError();
  return Object.assign(new Error('The hub wants this signed'), { status });
}

function refuse(res: express.Response, error: unknown): void {
  const { status, message, newest } = error as { status?: number; message: string; newest?: number };
  res.status(status ?? 400).json({ error: message, ...(newest === undefined ? {} : { newest }) });
}

const signedWord = (req: express.Request): string | undefined => {
  const signed = (req.body as { signed?: unknown } | undefined)?.signed;
  return typeof signed === 'string' && signed ? signed : undefined;
};

type RegisterUserRoutesDeps = {
  userService: UserService;
  hubRelayClient?: EmbeddedHubRelayClientLike;
  /** On a phone's node, with `hubRelayClient`: what the hub must hear of even if there is no network now. */
  hubOutbox?: HubOutbox;
};

export function registerUserRoutes(
  app: express.Application,
  { userService, hubRelayClient, hubOutbox }: RegisterUserRoutesDeps,
): void {
  const publicResponse = <T extends { profile?: QuestionAnswer[] }>(record: T) => {
    const { knownPeople: _contacts, blockedUserIds: _blocks, receivedBlockSignals: _received,
      sharedBlockSignals: _shared, talkFilters: _filters, ...publicFields } = record as T & {
        knownPeople?: unknown; blockedUserIds?: unknown; receivedBlockSignals?: unknown;
        sharedBlockSignals?: unknown; talkFilters?: unknown;
      };
    return {
      ...publicFields,
      profile: (record.profile || []).filter((entry) => (entry.visibility || 'public') === 'public'),
      knownPeople: [],
    };
  };
  const getRemotePublicUser = async (userId: string) => {
    if (!hubRelayClient) return null;
    try {
      const remoteUser = await hubRelayClient.getPublicUser(userId);
      return remoteUser?.id ? publicResponse(remoteUser) : null;
    } catch {
      return null;
    }
  };

  // The person's record as they signed it (src/shared/own-word.ts). The plain fields beside it count only without a
  // signature: they come from an app before 1.0.519, or are for a hub from before.
  app.post('/api/users', async (req, res) => {
    try {
      const signed = signedWord(req);
      const id = String((req.body as { id?: unknown })?.id ?? '');
      const user = signed ? await userService.takeSignedRecord(id, signed) : await userService.upsertPublicUser(req.body);
      if (hubRelayClient) {
        // A phone must not acknowledge a public key before the hub has it. Peers on other
        // phones resolve this record through the hub to establish their direct P2P channel.
        // A 503 makes the browser's background publisher retry instead of silently losing it.
        try {
          await hubRelayClient.upsertPublicUser(signed ? { ...user, id, signed } : user);
        } catch (error) {
          const refusal = fromHub(error);
          if (refusal) throw refusal;
          res.status(503).json({ error: 'Could not publish public user to hub' });
          return;
        }
      }
      res.json(publicResponse(user));
    } catch (error) {
      refuse(res, error);
    }
  });

  app.get('/api/users/:id', async (req, res) => {
    try {
      const rawViewer = req.query.viewerId;
      const qViewer = typeof rawViewer === 'string' ? rawViewer.trim() : '';
      if (qViewer && qViewer !== req.params.id) {
        // Only need the "blocked by target" direction — one Gun read instead of two.
        const blockedByTarget = await userService.isBlocked(req.params.id, qViewer);
        if (blockedByTarget) {
          res.status(403).json({ error: 'Profile is not available', blockedBy: true });
          return;
        }
      }
      // A caller-supplied viewerId is not authentication. Until contact views have a verified
      // audience, this public route serves only public profile rows even to a claimed owner.
      const user = await userService.getUser(req.params.id, { viewerId: null });
      if ((!user.id || !user.pub || !user.epub) && hubRelayClient) {
        const remoteUser = await getRemotePublicUser(req.params.id);
        if (remoteUser?.id) {
          res.json(remoteUser);
          return;
        }
      }
      res.json(publicResponse(user));
    } catch (error) {
      const remoteUser = await getRemotePublicUser(req.params.id);
      if (remoteUser?.id) {
        res.json(remoteUser);
        return;
      }
      res.status(404).json({ error: (error as Error).message });
    }
  });

  // Apps before 1.0.519; since then the profile is part of the signed record.
  app.post('/api/users/:id/public-profile-foundation', async (req, res) => {
    try {
      userService.assertUnsignedAllowed(req.params.id);
      const body = req.body as {
        headshot?: string;
        languages?: string[];
        profile?: QuestionAnswer[];
        interests?: Tag[];
      };
      await userService.updatePublicProfileFoundation(req.params.id, {
        headshot: typeof body.headshot === 'string' ? body.headshot : '',
        languages: Array.isArray(body.languages) ? body.languages : ['en'],
        profile: Array.isArray(body.profile)
          ? body.profile.filter((entry) => entry && typeof entry === 'object' && (entry.visibility || 'public') === 'public')
          : [],
        interests: Array.isArray(body.interests) ? body.interests : [],
      });
      res.json({ ok: true });
    } catch (error) {
      refuse(res, error);
    }
  });

  // The former CRUD API let any caller enumerate or publish another user's private contact
  // notes on a public Gun path. Browser contacts now live in the owner's encrypted core data.
  const retiredKnownPeople = (_req: express.Request, res: express.Response) => {
    res.status(410).json({ error: 'Known people are private to the device core' });
  };
  app.all('/api/users/:id/known-people', retiredKnownPeople);
  app.all('/api/users/:id/known-people/:targetId', retiredKnownPeople);

  app.put('/api/users/:id/friend-marks/:targetId', async (req, res) => {
    try {
      const mark = req.body as { markerUserId?: unknown; targetUserId?: unknown };
      if (mark?.markerUserId !== req.params.id || mark?.targetUserId !== req.params.targetId) {
        res.status(400).json({ error: 'friend mark route does not match its signed identities' });
        return;
      }
      if (hubRelayClient?.setFriendMark) {
        // A phone may not have the target's public record cached locally. The hub does, and it is
        // the authority used by the room-creation gate, so validate/store there first. Keep a
        // best-effort local mirror for offline reads without letting an incomplete phone cache
        // reject an otherwise valid network-level mark.
        const result = await hubRelayClient.setFriendMark(req.params.id, req.params.targetId, mark);
        void userService.setFriendMark(mark).catch(() => undefined);
        res.json({ ok: true, ...result });
        return;
      }
      const result = await userService.setFriendMark(mark);
      res.json({ ok: true, ...result });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  // A rating or "is an adult", signed by the person who says it (shared/person-mark.ts).
  app.put('/api/users/:id/person-marks/:targetId', async (req, res) => {
    try {
      const mark = req.body as { markerUserId?: unknown; targetUserId?: unknown };
      if (mark?.markerUserId !== req.params.id || mark?.targetUserId !== req.params.targetId) {
        res.status(400).json({ error: 'person mark route does not match its signed identities' });
        return;
      }
      if (hubRelayClient?.setPersonMark) {
        const answer = await hubRelayClient.setPersonMark(req.params.id, req.params.targetId, mark);
        res.status(answer.status).json(answer.body);
        return;
      }
      await userService.setPersonMark(mark);
      res.json({ ok: true });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  // The hub counts credit; a phone's own copy of a record does not have the numbers.
  app.get('/api/users/:id/credit', async (req, res) => {
    const viewerId = typeof req.query.viewerId === 'string' ? req.query.viewerId.trim() : '';
    try {
      const answer = await hubRelayClient?.getCredit?.(req.params.id, viewerId).catch(() => null);
      if (answer) {
        res.status(answer.status).json(answer.body);
        return;
      }
      const isOwner = viewerId === req.params.id;
      if (viewerId && !isOwner && await userService.isBlocked(req.params.id, viewerId)) {
        res.status(403).json({ error: 'Profile is not available', blockedBy: true });
        return;
      }
      const { reputation } = await userService.getUser(req.params.id, { viewerId: null });
      res.json(reputation?.isHidden && !isOwner ? { isHidden: true } : reputation);
    } catch (error) {
      res.status(404).json({ error: (error as Error).message });
    }
  });

  app.get('/api/users/:id/room-creation-credit', async (req, res) => {
    try {
      const creatorPub = typeof req.query.creatorPub === 'string' ? req.query.creatorPub.trim() : '';
      if (!creatorPub) {
        res.status(400).json({ error: 'creatorPub required' });
        return;
      }
      const credit = hubRelayClient?.getRoomCreationCredit
        ? await hubRelayClient.getRoomCreationCredit(req.params.id, creatorPub)
        : await userService.getRoomCreationCredit(req.params.id, creatorPub);
      res.json(credit);
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  // No GET /api/users/:id/blocks — that would enumerate a user's full block list, which the
  // block-pairs storage (src/shared/block-pair.ts) deliberately doesn't support. Use
  // block-status/:targetId below for a specific-pair check instead.

  app.get('/api/users/:id/block-status/:targetId', async (req, res) => {
    try {
      const local = await userService.getBlockStatus(req.params.id, req.params.targetId);
      // On a phone, a block made on ANOTHER phone reaches only the hub (see the relay below), so
      // ask it too; this phone's own answer stands when the hub cannot be reached.
      const remote = hubRelayClient?.getBlockStatus
        ? await hubRelayClient.getBlockStatus(req.params.id, req.params.targetId).catch(() => null)
        : null;
      // The hub's word about my own block is old while my latest one still waits to be sent.
      const blocked = local.blocked || (remote?.blocked === true && !hubOutbox?.isWaiting(blockKey(req.params.id, req.params.targetId)));
      const blockedBy = local.blockedBy || remote?.blockedBy === true;
      const status = { blocked, blockedBy, eitherBlocked: blocked || blockedBy };
      res.json(status);
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  app.post('/api/users/:id/blocks', async (req, res) => {
    try {
      const { targetId } = req.body as { targetId?: string };
      if (!targetId) {
        res.status(400).json({ error: 'targetId required' });
        return;
      }
      const signed = signedWord(req);
      const result = await userService.blockUser(req.params.id, targetId, signed);
      // A phone node holds the block in its own store only; the blocked person's device learns it
      // from the hub (phone-path 04, 2026-10-14: Alice's phone never knew Bob had blocked her).
      // Without a network it waits here and goes out later (BUG-15).
      void hubOutbox?.offer(blockKey(req.params.id, targetId), 'setBlock', req.params.id, targetId, true, signed);
      res.json({ ok: true, ...result });
    } catch (error) {
      refuse(res, error);
    }
  });

  app.delete('/api/users/:id/blocks/:targetId', async (req, res) => {
    try {
      const signed = signedWord(req);
      const result = await userService.unblockUser(req.params.id, req.params.targetId, signed);
      void hubOutbox?.offer(blockKey(req.params.id, req.params.targetId), 'setBlock', req.params.id, req.params.targetId, false, signed);
      res.json({ ok: true, ...result });
    } catch (error) {
      refuse(res, error);
    }
  });

  // An unsigned vote, for tests only: on a real hub three calls would make anybody 18+. The app
  // sends signed marks (`person-mark.ts`).
  if (process.env.E2E_GUN_MEMORY_ONLY === '1') {
    app.post('/api/users/:id/age-verify', async (req, res) => {
      try {
        await userService.vouchAgeVerified(req.params.id);
        res.json({ ok: true });
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    });
  }
}
