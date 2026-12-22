/** @jest-environment jsdom */

import { TextEncoder as NodeTextEncoder } from 'util';
import { IinPublicApp } from '../../web/app/app';
import { WebTalkService } from '../../web/services/web-talk-service';

/**
 * A Talk made before the graph links were up kept a content-hash id while the graph sent it under
 * its own: the author and the receiver knew one Talk by two ids (four-phone Nearby, M10, 2026-12-22).
 */
describe('a new Talk takes its id from the graph as soon as the core is connected', () => {
  beforeAll(() => { (globalThis as any).TextEncoder ??= NodeTextEncoder; }); // jsdom has none

  const GRAPH_ID = `1797956977409-${'a'.repeat(32)}-e`;

  function appWithCore(core: jest.Mock | null) {
    const app = Object.create(IinPublicApp.prototype) as any;
    Object.defineProperty(app, 'coreRequest', { value: core });
    app.gunService = { isBridgeReady: () => false, getStoredPair: () => null };
    app.deviceGraphRuntime = { connect: () => ({ host: 'worker', core, changes: null, offerBatcher: null, manyOfferBatcher: null }) };
    app.whereaboutsTracking = { useNodeHost: jest.fn() };
    app.contentNodeService = { useHost: jest.fn() };
    app.conversationService = { useNodeHost: jest.fn() };
    app.talkService = new WebTalkService(app.gunService, undefined);
    app.startGraphLinks = jest.fn(() => new Promise(() => undefined)); // still starting
    return app;
  }

  const draft = { title: 'Do you play tennis?', type: 'flow', questions: [{ id: 'q', text: 'Do you play tennis?', answers: [{ id: 'a', text: 'Yes', isMatch: true }] }] };

  it('without waiting for the links', async () => {
    const core = jest.fn(async (request: { name: string }) => (request.name === 'graph.newTalkId' ? GRAPH_ID : null));
    const app = appWithCore(core);
    await app.resolveCoreHost(null);
    expect((await app.talkService.createTalk(draft, 'me')).id).toBe(GRAPH_ID);
  });

  it('and keeps the content hash where the core hands out none', async () => {
    const app = appWithCore(jest.fn(async () => null));
    await app.resolveCoreHost(null);
    expect((await app.talkService.createTalk(draft, 'me')).id).toMatch(/^bagu/);
  });
});
