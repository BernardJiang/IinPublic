import { createHash } from 'node:crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import SEA from 'gun/sea';
import { BackgroundTalkAgent } from '../../server/services/background-talk-agent';
import { mailboxAckLock, mailboxAckLockOf, mailboxAckProof } from '../../shared/mailbox-ack';
import { BACKGROUND_AGENT_MAX_EVENTS, type BackgroundTalkAgentConfig } from '../../shared/background-talk-agent';
import type { P2PMeshTalkBodyPayload, P2PMeshTalkResponsePayload } from '../../shared/p2p-mesh-protocol';

const intakeFilters = {
  contactsOnlyTalks: false,
  allowedLanguages: ['en'],
  requireGoodGrammar: false,
  blockDirtyWords: false,
  allowedTalkTypes: ['flow', 'survey', 'tag', 'route'] as Array<'flow' | 'survey' | 'tag' | 'route'>,
  customBlockedTerms: [],
  dirtyWords: [],
};

describe('BackgroundTalkAgent encrypted mailbox cycle', () => {
  let directory = '';
  const originalFetch = global.fetch;

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'iinpublic-background-agent-'));
  });

  afterEach(async () => {
    global.fetch = originalFetch;
    await fs.rm(directory, { recursive: true, force: true });
  });

  test('decrypts, exact-auto-answers, relays, journals, and only then acks', async () => {
    const author = await SEA.pair();
    const receiver = await SEA.pair();
    const talk = {
      id: 'talk-1',
      type: 'flow',
      title: 'Coffee',
      questions: [{
        id: 'q1',
        text: 'Coffee?',
        answers: [{ id: 'yes', text: 'Yes', isMatch: true }, { id: 'no', text: 'No' }],
      }],
    };
    const payload: P2PMeshTalkBodyPayload = {
      roomId: 'room-1',
      broadcastAt: new Date(0).toISOString(),
      talkId: 'talk-1',
      authorId: 'author',
      authorName: 'Author',
      authorEpub: author.epub,
      title: 'Coffee',
      questionCount: 1,
      talkData: talk,
    };
    const outerSecret = await SEA.secret(receiver.epub, author);
    const outer = JSON.stringify({
      senderEpub: author.epub,
      ct: await SEA.encrypt(JSON.stringify(payload), outerSecret!),
    });
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    global.fetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, ...(init ? { init } : {}) });
      if (url.includes('/block-status/')) {
        return new Response(JSON.stringify({ eitherBlocked: false }), { status: 200 });
      }
      if (!init?.method) {
        return new Response(JSON.stringify({ envelopes: [{ id: 'body-1', ciphertext: outer }] }), { status: 200 });
      }
      if (init.method === 'POST') return new Response(JSON.stringify({ stored: true }), { status: 201 });
      if (init.method === 'DELETE') return new Response(JSON.stringify({ deleted: true }), { status: 200 });
      return new Response('', { status: 500 });
    }) as typeof fetch;
    const relayed: Array<{ recipientId: string; envelope: { id: string; ciphertext: string } }> = [];
    const agent = new BackgroundTalkAgent(
      'http://127.0.0.1:8088',
      path.join(directory, 'journal.sea'),
      async (recipientId, envelope) => { relayed.push({ recipientId, envelope }); },
    );
    const config: BackgroundTalkAgentConfig = {
      version: 1,
      enabled: true,
      userId: 'receiver',
      stageName: 'Receiver',
      activeRoomId: 'room-1',
      autoAnswerEnabled: true,
      answerRules: [{
        questionText: 'Coffee?',
        answerTexts: ['Yes', 'No'],
        selectedAnswerTexts: ['Yes'],
        selectionMode: 'single',
      }],
      chatbotTemplates: {},
      authoredTalks: {},
      intakeFilters,
      ageVerified: true,
    };
    await agent.provision(config, receiver as any);
    const events = await agent.drain();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'incoming-talk', envelopeId: 'body-1' });
    expect(relayed).toHaveLength(1);
    expect(relayed[0]?.recipientId).toBe('author');
    expect(calls.at(-1)?.init?.method).toBe('DELETE');

    const responseWrapper = JSON.parse(relayed[0]!.envelope.ciphertext);
    expect(mailboxAckLockOf(relayed[0]!.envelope.ciphertext)).toBe(
      mailboxAckLock(mailboxAckProof((await SEA.secret(responseWrapper.senderEpub, author))!, responseWrapper.ct)));
    const authorSecret = await SEA.secret(responseWrapper.senderEpub, author);
    const response = await SEA.decrypt(responseWrapper.ct, authorSecret!) as P2PMeshTalkResponsePayload;
    expect(response).toMatchObject({ talkId: 'talk-1', authorId: 'author', responderId: 'receiver', version: 1 });
    const responseSecret = await SEA.secret(response.responderEpub!, author);
    const privatePayload = await SEA.decrypt(response.payloadCiphertext, responseSecret!) as any;
    expect(privatePayload.answers).toEqual([
      { questionId: 'q1', answerId: 'yes', answerText: 'Yes', mode: 'auto' },
    ]);

    const restored = new BackgroundTalkAgent('http://127.0.0.1:8088', path.join(directory, 'journal.sea'));
    await restored.provision(config, receiver as any);
    expect(restored.listEvents()).toHaveLength(1);
    await restored.acknowledge([events[0]!.id]);
    expect(restored.listEvents()).toEqual([]);

    // Erase this device: the keys, settings, events and journal file all go.
    await agent.forget();
    expect(agent.status()).toEqual({ provisioned: false, enabled: false, pendingEvents: 0 });
    await expect(fs.stat(path.join(directory, 'journal.sea'))).rejects.toThrow();
  });

  test('does not delete the incoming Talk when durable relay fails', async () => {
    const author = await SEA.pair();
    const receiver = await SEA.pair();
    const payload: P2PMeshTalkBodyPayload = {
      roomId: 'room-1', broadcastAt: new Date(0).toISOString(), talkId: 'talk-1', authorId: 'author',
      authorName: 'Author', authorEpub: author.epub, title: 'Coffee', questionCount: 1,
      talkData: { id: 'talk-1', type: 'flow', questions: [{ id: 'q1', text: 'Coffee?', answers: [{ id: 'yes', text: 'Yes', isMatch: true }] }] },
    };
    const secret = await SEA.secret(receiver.epub, author);
    const ciphertext = JSON.stringify({ senderEpub: author.epub, ct: await SEA.encrypt(JSON.stringify(payload), secret!) });
    const methods: string[] = [];
    global.fetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      methods.push(init?.method || 'GET');
      if (String(input).includes('/block-status/')) {
        return new Response(JSON.stringify({ eitherBlocked: false }), { status: 200 });
      }
      if (!init?.method) return new Response(JSON.stringify({ envelopes: [{ id: 'body-1', ciphertext }] }), { status: 200 });
      return new Response(JSON.stringify({ stored: true }), { status: 201 });
    }) as typeof fetch;
    const agent = new BackgroundTalkAgent(
      'http://127.0.0.1:8088',
      path.join(directory, 'journal.sea'),
      async () => { throw new Error('hub offline'); },
    );
    await agent.provision({
      version: 1, enabled: true, userId: 'receiver', stageName: 'Receiver', activeRoomId: 'room-1',
      autoAnswerEnabled: true,
      answerRules: [{ questionText: 'Coffee?', answerTexts: ['Yes'], selectedAnswerTexts: ['Yes'], selectionMode: 'single' }],
      chatbotTemplates: {}, authoredTalks: {}, intakeFilters, ageVerified: true,
    }, receiver as any);
    await expect(agent.drain()).resolves.toEqual([]);
    expect(methods).toEqual(['GET', 'GET', 'POST']);
    expect(agent.listEvents()).toEqual([]);
  });

  test('preserves an unanswered Talk for the UI when legacy rule data is malformed', async () => {
    const author = await SEA.pair();
    const receiver = await SEA.pair();
    const payload: P2PMeshTalkBodyPayload = {
      roomId: 'room-1', broadcastAt: new Date().toISOString(), talkId: 'unknown-talk', authorId: 'author',
      authorName: 'Author', authorEpub: author.epub, title: 'Coffee', questionCount: 1,
      talkData: { id: 'unknown-talk', type: 'flow', language: 'en', questions: [{ id: 'q1', text: 'Coffee?', answers: [{ id: 'yes', text: 'Yes' }] }] },
    };
    const secret = await SEA.secret(receiver.epub, author);
    const ciphertext = JSON.stringify({ senderEpub: author.epub, ct: await SEA.encrypt(JSON.stringify(payload), secret!) });
    const methods: string[] = [];
    global.fetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      methods.push(init?.method || 'GET');
      if (String(input).includes('/block-status/')) return new Response(JSON.stringify({ eitherBlocked: false }), { status: 200 });
      if (!init?.method) return new Response(JSON.stringify({ envelopes: [{ id: 'unknown-1', ciphertext }] }), { status: 200 });
      if (init.method === 'DELETE') return new Response(JSON.stringify({ deleted: true }), { status: 200 });
      return new Response('', { status: 500 });
    }) as typeof fetch;
    const relay = jest.fn();
    const agent = new BackgroundTalkAgent('http://127.0.0.1:8088', path.join(directory, 'journal.sea'), relay);
    await agent.provision({
      version: 1, enabled: true, userId: 'receiver', stageName: 'Receiver', activeRoomId: 'room-1',
      autoAnswerEnabled: true, answerRules: {} as any, chatbotTemplates: {}, authoredTalks: {}, intakeFilters, ageVerified: true,
    }, receiver as any);
    const events = await agent.drain();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'incoming-talk', envelopeId: 'unknown-1' });
    expect(events[0]).not.toHaveProperty('answers');
    expect(agent.listEvents()).toHaveLength(1);
    expect(methods).toEqual(['GET', 'GET', 'DELETE']);
    expect(relay).not.toHaveBeenCalled();
  });

  test('retains the mailbox envelope when unacknowledged events fill the journal', async () => {
    const author = await SEA.pair();
    const receiver = await SEA.pair();
    const payload: P2PMeshTalkBodyPayload = {
      roomId: 'room-1', broadcastAt: new Date(0).toISOString(), talkId: 'new-talk', authorId: 'author',
      authorName: 'Author', authorEpub: author.epub, title: 'Coffee', questionCount: 1,
      talkData: { id: 'new-talk', type: 'flow', language: 'en', questions: [{ id: 'q1', text: 'Coffee?', answers: [{ id: 'yes', text: 'Yes' }] }] },
    };
    const secret = await SEA.secret(receiver.epub, author);
    const ciphertext = JSON.stringify({ senderEpub: author.epub, ct: await SEA.encrypt(JSON.stringify(payload), secret!) });
    const saved = Array.from({ length: BACKGROUND_AGENT_MAX_EVENTS }, (_, i) => ({
      version: 1, id: `background:old-${i}`, kind: 'incoming-talk', createdAt: new Date(0).toISOString(),
      envelopeId: `old-${i}`, payload,
    }));
    const journal = path.join(directory, 'journal.sea');
    const owner = createHash('sha256').update(JSON.stringify([receiver.pub, 'receiver'])).digest('hex');
    await fs.writeFile(`${journal}.${owner}`, String(await SEA.encrypt(JSON.stringify(saved), receiver as any)));
    const methods: string[] = [];
    global.fetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      methods.push(init?.method || 'GET');
      if (String(input).includes('/block-status/')) return new Response(JSON.stringify({ eitherBlocked: false }), { status: 200 });
      if (!init?.method) return new Response(JSON.stringify({ envelopes: [{ id: 'new', ciphertext }] }), { status: 200 });
      return new Response(JSON.stringify({ deleted: true }), { status: 200 });
    }) as typeof fetch;
    const agent = new BackgroundTalkAgent('http://127.0.0.1:8088', journal);
    await agent.provision({
      version: 1, enabled: true, userId: 'receiver', stageName: 'Receiver', activeRoomId: 'room-1',
      autoAnswerEnabled: true, answerRules: [], chatbotTemplates: {}, authoredTalks: {}, intakeFilters, ageVerified: true,
    }, receiver as any);
    await expect(agent.drain()).resolves.toEqual([]);
    expect(methods).toEqual(['GET']);
    expect(agent.listEvents()).toHaveLength(BACKGROUND_AGENT_MAX_EVENTS);
    await agent.acknowledge(['background:old-0']);
    await expect(agent.drain()).resolves.toMatchObject([{ id: 'background:new' }]);
    expect(methods.at(-1)).toBe('DELETE');
    expect(agent.listEvents()).toHaveLength(BACKGROUND_AGENT_MAX_EVENTS);
  });

  test('does not answer or delete a Talk after the room policy changes during intake', async () => {
    const author = await SEA.pair();
    const receiver = await SEA.pair();
    const payload: P2PMeshTalkBodyPayload = {
      roomId: 'room-1', broadcastAt: new Date(0).toISOString(), talkId: 'talk-1', authorId: 'author',
      authorName: 'Author', authorEpub: author.epub, title: 'Coffee', questionCount: 1,
      talkData: { id: 'talk-1', type: 'flow', language: 'en', questions: [{ id: 'q1', text: 'Coffee?', answers: [{ id: 'yes', text: 'Yes' }] }] },
    };
    const secret = await SEA.secret(receiver.epub, author);
    const ciphertext = JSON.stringify({ senderEpub: author.epub, ct: await SEA.encrypt(JSON.stringify(payload), secret!) });
    let release!: () => void;
    let entered!: () => void;
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const enteredBlockLookup = new Promise<void>((resolve) => { entered = resolve; });
    const methods: string[] = [];
    global.fetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      methods.push(init?.method || 'GET');
      if (String(input).includes('/block-status/')) {
        entered();
        await waiting;
        return new Response(JSON.stringify({ eitherBlocked: false }), { status: 200 });
      }
      if (!init?.method) return new Response(JSON.stringify({ envelopes: [{ id: 'body-1', ciphertext }] }), { status: 200 });
      return new Response(JSON.stringify({ stored: true }), { status: 201 });
    }) as typeof fetch;
    const agent = new BackgroundTalkAgent('http://127.0.0.1:8088', path.join(directory, 'journal.sea'));
    const config: BackgroundTalkAgentConfig = {
      version: 1, enabled: true, userId: 'receiver', stageName: 'Receiver', activeRoomId: 'room-1',
      autoAnswerEnabled: true,
      answerRules: [{ questionText: 'Coffee?', answerTexts: ['Yes'], selectedAnswerTexts: ['Yes'], selectionMode: 'single' }],
      chatbotTemplates: {}, authoredTalks: {}, intakeFilters, ageVerified: true,
    };
    await agent.provision(config, receiver as any);
    const drain = agent.drain();
    await enteredBlockLookup;
    await agent.provision({ ...config, activeRoomId: 'room-2' }, receiver as any);
    release();
    await expect(drain).resolves.toEqual([]);
    expect(methods).toEqual(['GET', 'GET']);
    expect(agent.listEvents()).toEqual([]);
  });

  test('does not cancel an in-flight drain when native repeats the same policy snapshot', async () => {
    const author = await SEA.pair();
    const receiver = await SEA.pair();
    const payload: P2PMeshTalkBodyPayload = {
      roomId: 'room-1', broadcastAt: new Date(0).toISOString(), talkId: 'talk-1', authorId: 'author',
      authorName: 'Author', authorEpub: author.epub, title: 'Coffee', questionCount: 1,
      talkData: { id: 'talk-1', type: 'flow', language: 'en', questions: [{ id: 'q1', text: 'Coffee?', answers: [{ id: 'yes', text: 'Yes' }] }] },
    };
    const secret = await SEA.secret(receiver.epub, author);
    const ciphertext = JSON.stringify({ senderEpub: author.epub, ct: await SEA.encrypt(JSON.stringify(payload), secret!) });
    const config: BackgroundTalkAgentConfig = {
      version: 1, enabled: true, userId: 'receiver', stageName: 'Receiver', activeRoomId: 'room-1',
      autoAnswerEnabled: false, answerRules: [], chatbotTemplates: {}, authoredTalks: {}, intakeFilters, ageVerified: true,
    };
    const agent = new BackgroundTalkAgent('http://127.0.0.1:8088', path.join(directory, 'journal.sea'));
    global.fetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('/block-status/')) {
        await agent.provision(structuredClone(config), receiver as any);
        return new Response(JSON.stringify({ eitherBlocked: false }), { status: 200 });
      }
      if (!init?.method) return new Response(JSON.stringify({ envelopes: [{ id: 'body-1', ciphertext }] }), { status: 200 });
      return new Response(JSON.stringify({ deleted: true }), { status: 200 });
    }) as typeof fetch;
    await agent.provision(config, receiver as any);
    await expect(agent.drain()).resolves.toMatchObject([{ id: 'background:body-1' }]);
  });

  test('keeps each identity\'s journal separate and ignores one without an owner', async () => {
    const author = await SEA.pair();
    const first = await SEA.pair();
    const second = await SEA.pair();
    const payload: P2PMeshTalkBodyPayload = {
      roomId: 'room-1', broadcastAt: new Date(0).toISOString(), talkId: 'talk-1', authorId: 'author',
      authorName: 'Author', authorEpub: author.epub, title: 'Coffee', questionCount: 1,
      talkData: { id: 'talk-1', type: 'flow', language: 'en', questions: [{ id: 'q1', text: 'Coffee?', answers: [{ id: 'yes', text: 'Yes' }] }] },
    };
    const journal = path.join(directory, 'journal.sea');
    const unscoped = [{ version: 1, id: 'background:old', kind: 'incoming-talk', createdAt: new Date(0).toISOString(), envelopeId: 'old', payload }];
    await fs.writeFile(journal, String(await SEA.encrypt(JSON.stringify(unscoped), first as any)));
    const secret = await SEA.secret(second.epub, author);
    const ciphertext = JSON.stringify({ senderEpub: author.epub, ct: await SEA.encrypt(JSON.stringify(payload), secret!) });
    global.fetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('/block-status/')) return new Response(JSON.stringify({ eitherBlocked: false }), { status: 200 });
      if (!init?.method) return new Response(JSON.stringify({ envelopes: [{ id: 'new', ciphertext }] }), { status: 200 });
      return new Response(JSON.stringify({ deleted: true }), { status: 200 });
    }) as typeof fetch;
    const agent = new BackgroundTalkAgent('http://127.0.0.1:8088', journal);
    const config: BackgroundTalkAgentConfig = {
      version: 1, enabled: true, userId: 'first', stageName: 'First', activeRoomId: 'room-1',
      autoAnswerEnabled: false, answerRules: [], chatbotTemplates: {}, authoredTalks: {}, intakeFilters, ageVerified: true,
    };
    await agent.provision(config, first as any);
    expect(agent.listEvents()).toEqual([]);
    await agent.provision({ ...config, userId: 'different-user-same-key' }, first as any);
    expect(agent.listEvents()).toEqual([]);
    await agent.provision({ ...config, userId: 'second' }, second as any);
    expect(agent.listEvents()).toEqual([]);
    await agent.drain();
    expect(agent.listEvents()).toMatchObject([{ id: 'background:new' }]);
    await agent.provision(config, first as any);
    expect(agent.listEvents()).toEqual([]);
    await agent.provision({ ...config, userId: 'second' }, second as any);
    expect(agent.listEvents()).toMatchObject([{ id: 'background:new' }]);
  });

  test('consumes a blocked Talk without answering or journaling it', async () => {
    const author = await SEA.pair();
    const receiver = await SEA.pair();
    const payload: P2PMeshTalkBodyPayload = {
      roomId: 'room-1', broadcastAt: new Date(0).toISOString(), talkId: 'talk-1', authorId: 'blocked-author',
      authorName: 'Blocked', authorEpub: author.epub, title: 'Coffee', questionCount: 1,
      talkData: { id: 'talk-1', type: 'flow', language: 'en', questions: [{ id: 'q1', text: 'Coffee?', answers: [{ id: 'yes', text: 'Yes' }] }] },
    };
    const secret = await SEA.secret(receiver.epub, author);
    const ciphertext = JSON.stringify({ senderEpub: author.epub, ct: await SEA.encrypt(JSON.stringify(payload), secret!) });
    const methods: string[] = [];
    global.fetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      methods.push(init?.method || 'GET');
      if (String(input).includes('/block-status/')) {
        return new Response(JSON.stringify({ eitherBlocked: true }), { status: 200 });
      }
      if (!init?.method) return new Response(JSON.stringify({ envelopes: [{ id: 'blocked-1', ciphertext }] }), { status: 200 });
      if (init.method === 'DELETE') return new Response(JSON.stringify({ deleted: true }), { status: 200 });
      return new Response('', { status: 500 });
    }) as typeof fetch;
    const relay = jest.fn(async () => undefined);
    const agent = new BackgroundTalkAgent('http://127.0.0.1:8088', path.join(directory, 'journal.sea'), relay);
    await agent.provision({
      version: 1, enabled: true, userId: 'receiver', stageName: 'Receiver', activeRoomId: 'room-1',
      autoAnswerEnabled: true,
      answerRules: [{ questionText: 'Coffee?', answerTexts: ['Yes'], selectedAnswerTexts: ['Yes'], selectionMode: 'single' }],
      chatbotTemplates: {}, authoredTalks: {}, intakeFilters, ageVerified: true,
    }, receiver as any);

    await expect(agent.drainDetailed()).resolves.toEqual({ events: [], discardedIds: ['blocked-1'] });
    expect(methods).toEqual(['GET', 'GET', 'DELETE']);
    expect(relay).not.toHaveBeenCalled();
    expect(agent.listEvents()).toEqual([]);
  });

  describe('policy snapshot binding (REQ-MOBILE-BG session)', () => {
    const base = (): BackgroundTalkAgentConfig => ({
      version: 1,
      enabled: true,
      userId: 'receiver',
      stageName: 'Receiver',
      activeRoomId: 'room-1',
      autoAnswerEnabled: true,
      answerRules: [],
      chatbotTemplates: {},
      authoredTalks: {},
      intakeFilters,
      ageVerified: true,
    });

    test('refuses a policy approved for another key and stops the running session', async () => {
      const receiver = await SEA.pair();
      const other = await SEA.pair();
      const agent = new BackgroundTalkAgent('http://127.0.0.1:8088', path.join(directory, 'journal.sea'));
      await agent.provision({ ...base(), publicKey: receiver.pub, revision: 1 }, receiver as any);
      expect(agent.status()).toMatchObject({ provisioned: true, enabled: true });
      await expect(agent.provision({ ...base(), publicKey: receiver.pub, revision: 2 }, other as any))
        .rejects.toThrow('different key');
      expect(agent.status()).toMatchObject({ provisioned: false, enabled: false });
      global.fetch = jest.fn(async () => { throw new Error('no network after a refused key'); }) as typeof fetch;
      await expect(agent.drainDetailed()).resolves.toEqual({ events: [], discardedIds: [] });
    });

    test('refuses a lower revision for the same identity and keeps the newer policy', async () => {
      const receiver = await SEA.pair();
      const agent = new BackgroundTalkAgent('http://127.0.0.1:8088', path.join(directory, 'journal.sea'));
      await agent.provision({ ...base(), publicKey: receiver.pub, revision: 200, enabled: false }, receiver as any);
      await expect(agent.provision({ ...base(), publicKey: receiver.pub, revision: 100 }, receiver as any))
        .rejects.toThrow('stale');
      expect(agent.status()).toMatchObject({ provisioned: true, enabled: false });
      await agent.provision({ ...base(), publicKey: receiver.pub, revision: 200, enabled: false }, receiver as any);
      await agent.provision({ ...base(), publicKey: receiver.pub, revision: 300 }, receiver as any);
      expect(agent.status()).toMatchObject({ enabled: true });
    });

    test('a new identity may start at any revision; snapshots without key or revision still work', async () => {
      const first = await SEA.pair();
      const second = await SEA.pair();
      const agent = new BackgroundTalkAgent('http://127.0.0.1:8088', path.join(directory, 'journal.sea'));
      await agent.provision({ ...base(), publicKey: first.pub, revision: 500 }, first as any);
      await agent.provision({ ...base(), userId: 'second', publicKey: second.pub, revision: 1 }, second as any);
      expect(agent.status()).toMatchObject({ provisioned: true, userId: 'second' });
      await agent.provision(base(), first as any);
      expect(agent.status()).toMatchObject({ provisioned: true, userId: 'receiver' });
      await expect(agent.provision({ ...base(), revision: -1 }, first as any)).rejects.toThrow('revision');
    });
  });
});
