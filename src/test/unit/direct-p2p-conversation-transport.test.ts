import { DirectP2PConversationTransport, DM_ACK_GRACE_MS, DM_OPEN_LINK_GRACE_MS, DM_PREPARE_TIMEOUT_MS } from '../../web/services/direct-p2p-conversation-transport';
import { messageMark } from '../../shared/conversation-reconcile';
import { GunMessageStore } from '../../web/services/gun-message-store';
import { getOrCreateP2PSession, releaseP2PSession } from '../../web/services/p2p-webrtc-session';
import type { WebGunService } from '../../web/services/web-gun-service';

async function waitForMockCall(mockFn: jest.Mock, timeoutMs = 1000): Promise<void> {
  const start = Date.now();
  while (mockFn.mock.calls.length === 0 && Date.now() - start < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('DirectP2PConversationTransport (P2P-H)', () => {
  let graphRecord: jest.Mock<Promise<void>, any[]>;
  let graphList: jest.Mock<Promise<any[]>, any[]>;
  const wire = {
    id: 'msg_test_1',
    senderId: 'alice',
    text: 'hello',
    timestamp: new Date().toISOString(),
    channel: 'public',
    transport: 'direct-p2p' as const,
  };

  beforeEach(() => {
    jest.spyOn(GunMessageStore.prototype, 'putMessageRecord').mockResolvedValue(undefined);
    graphRecord = jest.fn(async () => undefined);
    graphList = jest.fn(async () => []);
    jest.spyOn(
      DirectP2PConversationTransport.prototype as unknown as { requireMessageLog: () => unknown },
      'requireMessageLog',
    ).mockReturnValue({ recordMessage: graphRecord, listMessages: graphList });
  });

  const mockGun = {
    getGun: () => ({
      get: () => ({
        get: () => ({
          get: () => ({ put: jest.fn() }),
        }),
        once: (cb: (d: undefined) => void) => cb(undefined),
      }),
    }),
    getStoredPair: () => ({ pub: 'pub_alice', epub: 'e', priv: 'p', epriv: 'ep' }),
    getPublicUser: async () => ({ pub: 'pub_bob' }),
  } as unknown as WebGunService;

  it('records plaintext in the graph log before completing a WebRTC send', async () => {
    const buildSpy = jest
      .spyOn(GunMessageStore.prototype, 'buildMessage')
      .mockResolvedValue(wire);
    const sendDm = jest.fn(async () => undefined);

    const transport = new DirectP2PConversationTransport(mockGun);
    jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockResolvedValue({
      sendDm,
      setLedgerHooks: jest.fn(),
      setOnRemoteDm: jest.fn(),
    });

    await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
    await waitForMockCall(sendDm);

    expect(buildSpy).toHaveBeenCalledWith(
      'conv1',
      'alice',
      'hello',
      expect.objectContaining({ transport: 'direct-p2p' }),
    );
    expect(sendDm).toHaveBeenCalledWith('alice', 'hello', 'public', wire);
    expect(graphRecord).toHaveBeenCalledWith('conv1', 'bob', expect.objectContaining({
      id: wire.id,
      senderId: 'alice',
      text: 'hello',
    }), expect.objectContaining({ conversationId: 'conv1', otherUserId: 'bob', senderId: 'alice', text: 'hello', wire }));

    buildSpy.mockRestore();
  });

  it('sends the message with the same time the sender already shows it with (both sides order by it)', async () => {
    const buildSpy = jest.spyOn(GunMessageStore.prototype, 'buildMessage').mockResolvedValue(wire);
    const putSpy = jest.spyOn(GunMessageStore.prototype, 'putMessageRecord').mockResolvedValue(undefined);
    const transport = new DirectP2PConversationTransport(mockGun);
    jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockResolvedValue({
      sendDm: jest.fn(async () => undefined), setLedgerHooks: jest.fn(), setOnRemoteDm: jest.fn(),
    });
    const shown = jest.spyOn(
      transport as unknown as { pushLiveMessage: (conversationId: string, message: { timestamp: Date }) => void },
      'pushLiveMessage',
    );
    await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
    const sentAt = (buildSpy.mock.calls[0]![3] as { sentAt?: Date }).sentAt;
    expect(sentAt).toBeInstanceOf(Date);
    expect(shown.mock.calls[0]![1].timestamp).toBe(sentAt);
    buildSpy.mockRestore();
    putSpy.mockRestore();
  });

  it('times an answer after the message it answers, whose sender\'s clock runs ahead (BUG-9)', async () => {
    const transport = new DirectP2PConversationTransport(mockGun);
    jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockResolvedValue({
      sendDm: jest.fn(async () => undefined), setLedgerHooks: jest.fn(), setOnRemoteDm: jest.fn(),
    });
    const buildSpy = jest.spyOn(GunMessageStore.prototype, 'buildMessage').mockImplementation(async (_conversation, senderId, text, opts) =>
      ({ ...wire, id: String(opts?.messageId), senderId, text, timestamp: opts!.sentAt!.toISOString() }));
    const theirs = new Date(Date.now() + 1_400);
    await transport.ingestMessageWire('conv1', 'alice', 'bob', { ...wire, id: 'q', senderId: 'bob', text: 'Coming?', timestamp: theirs.toISOString() });
    await transport.sendMessage('conv1', 'alice', 'Yes', { otherUserId: 'bob' });
    await transport.sendMessage('conv1', 'alice', 'at six', { otherUserId: 'bob' });
    const shown = transport.liveMessages('conv1');
    expect(shown.map((message) => message.text)).toEqual(['Coming?', 'Yes', 'at six']);
    expect(shown[1]!.timestamp.getTime()).toBe(theirs.getTime() + 1);
    expect(shown[0]!.receivedAt).toEqual(expect.any(Number)); // when it came, for the unread mark
    expect(shown[1]!.receivedAt).toBeUndefined();
    buildSpy.mockRestore();
  });

  it('takes a message I had before I erased my data as received, without showing or storing it (BUG-45)', async () => {
    const transport = new DirectP2PConversationTransport(mockGun);
    transport.setMessageLogHooks({ recordMessage: graphRecord, listMessages: async () => [], erasedMarks: async () => [messageMark('old')] });
    graphRecord.mockClear();
    await transport.ingestMessageWire('conv1', 'alice', 'bob', { ...wire, id: 'old', senderId: 'bob', text: 'an old answer' } as any);
    await transport.ingestMessageWire('conv1', 'alice', 'bob', { ...wire, id: 'new', senderId: 'bob', text: 'still there?' } as any);
    expect(transport.liveMessages('conv1').map((message) => message.id)).toEqual(['new']);
    expect(graphRecord.mock.calls.map((call: any[]) => call[2].id)).toEqual(['new']);
  });

  it('passes an explicit message id to the wire codec and graph for idempotent sends', async () => {
    const buildSpy = jest
      .spyOn(GunMessageStore.prototype, 'buildMessage')
      .mockResolvedValue({ ...wire, id: 'bafy-auto-share-msg' });
    const sendDm = jest.fn(async () => undefined);

    const transport = new DirectP2PConversationTransport(mockGun);
    jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockResolvedValue({
      sendDm,
      setLedgerHooks: jest.fn(),
      setOnRemoteDm: jest.fn(),
    });

    await transport.sendMessage('conv1', 'alice', 'ipfs://bafy...', {
      otherUserId: 'bob',
      messageId: 'bafy-auto-share-msg',
      channel: 'known',
    });

    expect(buildSpy).toHaveBeenCalledWith(
      'conv1',
      'alice',
      'ipfs://bafy...',
      expect.objectContaining({
        transport: 'direct-p2p',
        messageId: 'bafy-auto-share-msg',
        channel: 'known',
      }),
    );
    expect(graphRecord).toHaveBeenCalledWith(
      'conv1',
      'bob',
      expect.objectContaining({ id: 'bafy-auto-share-msg', text: 'ipfs://bafy...' }),
      expect.objectContaining({ wire: expect.objectContaining({ id: 'bafy-auto-share-msg' }) }),
    );

    buildSpy.mockRestore();
  });

  it('fires the undeliverable handler with the wire + recipient when WebRTC send fails (Phase 4 mailbox)', async () => {
    const buildSpy = jest
      .spyOn(GunMessageStore.prototype, 'buildMessage')
      .mockResolvedValue(wire);
    const sendDm = jest.fn(async () => {
      throw new Error('DataChannel not connected (peer offline)');
    });

    const transport = new DirectP2PConversationTransport(mockGun);
    jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockResolvedValue({
      sendDm,
      setLedgerHooks: jest.fn(),
      setOnRemoteDm: jest.fn(),
    });
    const onUndeliverable = jest.fn();
    transport.setUndeliverableHandler(onUndeliverable);

    await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });

    await waitForMockCall(sendDm);
    await waitForMockCall(onUndeliverable);
    expect(sendDm).toHaveBeenCalled();
    expect(onUndeliverable).toHaveBeenCalledWith(wire, 'conv1', 'bob', undefined, {});
    buildSpy.mockRestore();
  });

  it('queues to the mailbox when the channel took the DM but the other side never acknowledged it (OPEN-122)', async () => {
    const buildSpy = jest.spyOn(GunMessageStore.prototype, 'buildMessage').mockResolvedValue(wire);
    const sendDm = jest.fn(async () => undefined);
    const waitForDmAck = jest.fn(async () => false);
    const transport = new DirectP2PConversationTransport(mockGun);
    jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockResolvedValue({
      sendDm, waitForDmAck, setLedgerHooks: jest.fn(), setOnRemoteDm: jest.fn(),
    });
    jest.spyOn(transport as unknown as { hasOpenLink: () => boolean }, 'hasOpenLink').mockReturnValue(true);
    const onUndeliverable = jest.fn();
    transport.setUndeliverableHandler(onUndeliverable);

    await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
    await waitForMockCall(onUndeliverable);
    expect(waitForDmAck).toHaveBeenCalledWith(wire.id, expect.any(Number));
    expect(onUndeliverable).toHaveBeenCalledWith(wire, 'conv1', 'bob', undefined, {});
    buildSpy.mockRestore();
  });

  // A message sent just as the phone changed networks sat in the mailbox for over 90 s although the
  // link was back in seconds (native-app/29, 2026-12-24).
  it('hands an unconfirmed DM over directly once the link to that person is back, and only once', async () => {
    const buildSpy = jest.spyOn(GunMessageStore.prototype, 'buildMessage').mockResolvedValue(wire);
    let answers = false;
    const session = {
      sendDm: jest.fn(async () => undefined), waitForDmAck: jest.fn(async () => answers),
      getState: jest.fn(() => 'failed'), reconnect: jest.fn(async () => undefined),
      setLedgerHooks: jest.fn(), setOnRemoteDm: jest.fn(),
    };
    const transport = new DirectP2PConversationTransport(mockGun);
    jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockResolvedValue(session);
    jest.spyOn(transport as unknown as { hasOpenLink: () => boolean }, 'hasOpenLink').mockReturnValue(true);
    const onUndeliverable = jest.fn();
    transport.setUndeliverableHandler(onUndeliverable);
    const notices: string[] = [];
    transport.setDeliveryNoticeListener((line) => notices.push(line));

    await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
    await waitForMockCall(onUndeliverable);
    await new Promise((resolve) => setTimeout(resolve, 0)); // the first delivery has ended

    expect(await transport.resendUnconfirmed('carol')).toBe(0);
    expect(await transport.resendUnconfirmed('bob')).toBe(0); // not confirmed this time either: kept
    expect(session.sendDm).toHaveBeenCalledTimes(2);
    answers = true;
    expect(await transport.resendUnconfirmed('bob')).toBe(1);
    expect(session.reconnect).toHaveBeenCalledTimes(2);
    expect(session.sendDm).toHaveBeenLastCalledWith('alice', 'hello', 'public', wire);
    expect(notices.at(-1)).toContain('delivered over WebRTC once the link was back');
    expect(await transport.resendUnconfirmed('bob')).toBe(0);
    expect(session.sendDm).toHaveBeenCalledTimes(3);
    expect(onUndeliverable).toHaveBeenCalledTimes(1); // one copy in the mailbox
    buildSpy.mockRestore();
  });

  it('does not use the mailbox once the other side acknowledged the DM', async () => {
    const buildSpy = jest.spyOn(GunMessageStore.prototype, 'buildMessage').mockResolvedValue(wire);
    const waitForDmAck = jest.fn(async () => true);
    const transport = new DirectP2PConversationTransport(mockGun);
    jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockResolvedValue({
      sendDm: jest.fn(async () => undefined), waitForDmAck, setLedgerHooks: jest.fn(), setOnRemoteDm: jest.fn(),
    });
    // An open link: otherwise the mailbox is used at once by design.
    jest.spyOn(transport as unknown as { hasOpenLink: () => boolean }, 'hasOpenLink').mockReturnValue(true);
    const onUndeliverable = jest.fn();
    transport.setUndeliverableHandler(onUndeliverable);

    await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
    await waitForMockCall(waitForDmAck);
    // Past the grace period: an acknowledged DM never goes to the mailbox.
    await new Promise((resolve) => setTimeout(resolve, 1_700));
    expect(onUndeliverable).not.toHaveBeenCalled();
    buildSpy.mockRestore();
  });

  describe('showing the sender their own message', () => {
    const sessionless = (transport: DirectP2PConversationTransport) => jest
      .spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor')
      .mockRejectedValue(new Error('no link in this test'));

    const shown = (transport: DirectP2PConversationTransport): string[] =>
      ((transport as unknown as { liveMessagesByConversation: Map<string, Array<{ text: string }>> })
        .liveMessagesByConversation.get('conv1') ?? []).map((message) => message.text);
    const deliveryState = (transport: DirectP2PConversationTransport): string | undefined =>
      (transport as unknown as {
        liveMessagesByConversation: Map<string, Array<{ deliveryState?: string }>>;
      }).liveMessagesByConversation.get('conv1')?.[0]?.deliveryState;

    afterEach(() => {
      jest.restoreAllMocks();
      jest.useRealTimers();
    });

    it('shows it before saving has finished', async () => {
      jest.useFakeTimers();
      const buildSpy = jest
        .spyOn(GunMessageStore.prototype, 'buildMessage')
        .mockReturnValue(new Promise(() => undefined));
      const transport = new DirectP2PConversationTransport(mockGun);
      sessionless(transport);

      void transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob', messageId: 'm1' }).catch(() => undefined);

      expect(shown(transport)).toEqual(['hello']);
      expect(deliveryState(transport)).toBe('sending');
      expect(buildSpy).toHaveBeenCalled();
    });

    it('marks a direct delivery sent without persisting UI delivery state', async () => {
      jest.spyOn(GunMessageStore.prototype, 'buildMessage').mockResolvedValue(wire);
      const putSpy = jest.spyOn(GunMessageStore.prototype, 'putMessageRecord').mockResolvedValue(undefined);
      const transport = new DirectP2PConversationTransport(mockGun);
      const sendDm = jest.fn(async () => undefined);
      jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockResolvedValue({
        sendDm, setLedgerHooks: jest.fn(), setOnRemoteDm: jest.fn(),
      });

      await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob', messageId: wire.id });
      await waitForMockCall(sendDm);
      await Promise.resolve();

      expect(deliveryState(transport)).toBe('sent');
      expect(putSpy).not.toHaveBeenCalled();
    });

    it.each([
      [true, 'queued'],
      [false, 'failed'],
    ] as const)('marks mailbox acceptance %s as %s', async (accepted, expectedState) => {
      jest.spyOn(GunMessageStore.prototype, 'buildMessage').mockResolvedValue(wire);
      const putSpy = jest.spyOn(GunMessageStore.prototype, 'putMessageRecord').mockResolvedValue(undefined);
      const transport = new DirectP2PConversationTransport(mockGun);
      sessionless(transport);
      const onUndeliverable = jest.fn(async () => accepted);
      transport.setUndeliverableHandler(onUndeliverable);

      await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob', messageId: wire.id });
      await waitForMockCall(onUndeliverable);
      await Promise.resolve();

      expect(deliveryState(transport)).toBe(expectedState);
      expect(putSpy).not.toHaveBeenCalled();
    });

    it('delivers without waiting for a slow save', async () => {
      jest.spyOn(GunMessageStore.prototype, 'buildMessage').mockResolvedValue(wire);
      graphRecord.mockReturnValue(new Promise(() => undefined));
      const sendDm = jest.fn(async () => undefined);
      const transport = new DirectP2PConversationTransport(mockGun);
      jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockResolvedValue({
        sendDm,
        setLedgerHooks: jest.fn(),
        setOnRemoteDm: jest.fn(),
      });

      void transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
      await waitForMockCall(sendDm);

      expect(sendDm).toHaveBeenCalledWith('alice', 'hello', 'public', wire);
    });

    it('takes it back and reports when saving fails', async () => {
      jest.spyOn(GunMessageStore.prototype, 'buildMessage').mockResolvedValue(wire);
      graphRecord.mockRejectedValue(new Error('graph write failed'));
      const transport = new DirectP2PConversationTransport(mockGun);
      sessionless(transport);

      await expect(transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' })).rejects.toThrow('graph write failed');

      expect(shown(transport)).toEqual([]);
    });

    it('reports a save that never finishes instead of leaving it pending', async () => {
      jest.useFakeTimers();
      jest.spyOn(GunMessageStore.prototype, 'buildMessage').mockReturnValue(new Promise(() => undefined));
      const transport = new DirectP2PConversationTransport(mockGun);
      sessionless(transport);

      const sending = transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
      const outcome = expect(sending).rejects.toThrow('timed out');
      await jest.advanceTimersByTimeAsync(DM_PREPARE_TIMEOUT_MS);
      await outcome;
    });

    it('gives the mailbox the key already used to encrypt the message', async () => {
      jest.spyOn(GunMessageStore.prototype, 'buildMessage').mockResolvedValue(wire);
      jest.spyOn(GunMessageStore.prototype, 'knownEpub').mockReturnValue('epub_bob');
      const transport = new DirectP2PConversationTransport(mockGun);
      sessionless(transport);
      const onUndeliverable = jest.fn();
      transport.setUndeliverableHandler(onUndeliverable);

      await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
      await waitForMockCall(onUndeliverable);

      expect(onUndeliverable).toHaveBeenCalledWith(wire, 'conv1', 'bob', 'epub_bob', {});
    });
  });

  it('shares the peer key found for the link, so the first message needs no second lookup', async () => {
    const remember = jest.spyOn(GunMessageStore.prototype, 'rememberEpub');
    const getPublicUser = jest.fn().mockResolvedValue({ pub: 'pub_bob', epub: 'epub_bob' });
    const transport = new DirectP2PConversationTransport({ ...mockGun, getPublicUser } as unknown as WebGunService);

    await (transport as unknown as { sessionFor: (c: string, l: string, o: string) => Promise<unknown> })
      .sessionFor('conv1', 'alice', 'bob')
      .catch(() => undefined);

    expect(remember).toHaveBeenCalledWith('bob', 'epub_bob');
  });

  it('keeps looking up a peer whose record has not synced yet', async () => {
    const getPublicUser = jest.fn()
      .mockRejectedValueOnce(new Error('No data found for key: users/bob'))
      .mockRejectedValueOnce(new Error('No data found for key: users/bob'))
      .mockResolvedValue({ pub: 'pub_bob', epub: 'epub_bob' });
    const transport = new DirectP2PConversationTransport({ ...mockGun, getPublicUser } as unknown as WebGunService);

    const pub = await (transport as unknown as { getUserPub: (id: string) => Promise<string> }).getUserPub('bob');

    expect(pub).toBe('pub_bob');
    expect(getPublicUser).toHaveBeenCalledTimes(3);
  });

  it('mail from someone makes my link to them look for their offer at once', async () => {
    // They have no working link to me and are dialling; a chat sends no knock (BUG-11, 2026-12-25).
    // My real session: the phones' own test bundle cannot replace a module's function.
    const session = getOrCreateP2PSession({ conversationId: 'conv1', localUserId: 'alice', remoteUserId: 'bob', gun: mockGun } as any);
    const lookForOffer = jest.spyOn(session, 'lookForOffer').mockImplementation(() => undefined);
    try {
      const transport = new DirectP2PConversationTransport(mockGun);
      await transport.ingestMessageWire('conv1', 'alice', 'bob', { ...wire, id: 'm-mail', senderId: 'bob' } as any);
      expect(lookForOffer).toHaveBeenCalledTimes(1);
      expect(graphRecord).toHaveBeenCalled(); // and the message is saved as before
    } finally {
      releaseP2PSession('conv1', 'alice');
    }
  });

  describe('choosing the mailbox', () => {
    const setUp = (sendDm: () => Promise<undefined>, linkOpen: boolean, waitForDmAck?: () => Promise<boolean>) => {
      const transport = new DirectP2PConversationTransport(mockGun);
      jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockResolvedValue({
        sendDm,
        ...(waitForDmAck ? { waitForDmAck } : {}),
        setLedgerHooks: jest.fn(),
        setOnRemoteDm: jest.fn(),
      });
      jest.spyOn(transport as unknown as { hasOpenLink: () => boolean }, 'hasOpenLink').mockReturnValue(linkOpen);
      const onUndeliverable = jest.fn();
      transport.setUndeliverableHandler(onUndeliverable);
      return { transport, onUndeliverable };
    };
    let buildSpy: jest.SpyInstance;

    beforeEach(() => {
      jest.useFakeTimers();
      buildSpy = jest.spyOn(GunMessageStore.prototype, 'buildMessage').mockResolvedValue(wire);
    });

    afterEach(() => {
      buildSpy.mockRestore();
      jest.useRealTimers();
    });

    it('uses the mailbox at once, and only once, when no direct link is open', async () => {
      let failLink: (error: Error) => void = () => undefined;
      const hanging = () => new Promise<undefined>((_resolve, reject) => { failLink = reject; });
      const { transport, onUndeliverable } = setUp(hanging, false);

      await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
      await jest.advanceTimersByTimeAsync(0);
      expect(onUndeliverable).toHaveBeenCalledWith(wire, 'conv1', 'bob', undefined, {});

      failLink(new Error('WebRTC connection timeout'));
      await jest.advanceTimersByTimeAsync(20_000);
      expect(onUndeliverable).toHaveBeenCalledTimes(1);
    });

    it('leaves the mailbox alone when an open link delivers', async () => {
      const { transport, onUndeliverable } = setUp(async () => undefined, true);

      await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
      await jest.advanceTimersByTimeAsync(20_000);
      expect(onUndeliverable).not.toHaveBeenCalled();
    });

    it('falls back to the mailbox when an open link stalls', async () => {
      const { transport, onUndeliverable } = setUp(() => new Promise<undefined>(() => undefined), true);

      await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
      await jest.advanceTimersByTimeAsync(DM_OPEN_LINK_GRACE_MS - 1);
      expect(onUndeliverable).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(onUndeliverable).toHaveBeenCalledTimes(1);
    });

    // A link to a phone that has just changed networks looks open for some seconds (2026-12-24).
    it('uses the mailbox too when an open link took the message and no ack comes, and only once', async () => {
      let ack: (acked: boolean) => void = () => undefined;
      const { transport, onUndeliverable } = setUp(async () => undefined, true, () => new Promise((resolve) => { ack = resolve; }));

      await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
      await jest.advanceTimersByTimeAsync(DM_ACK_GRACE_MS - 1);
      expect(onUndeliverable).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(onUndeliverable).toHaveBeenCalledTimes(1);
      ack(false);
      await jest.advanceTimersByTimeAsync(20_000);
      expect(onUndeliverable).toHaveBeenCalledTimes(1);
    });
  });

  it('does NOT fire the undeliverable handler when WebRTC delivery succeeds', async () => {
    const buildSpy = jest
      .spyOn(GunMessageStore.prototype, 'buildMessage')
      .mockResolvedValue(wire);
    const transport = new DirectP2PConversationTransport(mockGun);
    jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockResolvedValue({
      sendDm: jest.fn(async () => undefined),
      setLedgerHooks: jest.fn(),
      setOnRemoteDm: jest.fn(),
    });
    jest.spyOn(transport as unknown as { hasOpenLink: () => boolean }, 'hasOpenLink').mockReturnValue(true);
    const onUndeliverable = jest.fn();
    transport.setUndeliverableHandler(onUndeliverable);

    await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });

    expect(onUndeliverable).not.toHaveBeenCalled();
    buildSpy.mockRestore();
  });

  it('subscribeToMessages reads durable history from the graph log', async () => {
    graphList.mockResolvedValue([{
      id: 'logged-1', senderId: 'bob', text: 'from graph',
      timestamp: '2026-11-11T00:00:00.000Z', channel: 'known',
    }]);
    const transport = new DirectP2PConversationTransport(mockGun);
    const cb = jest.fn();
    jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockRejectedValue(new Error('offline'));
    transport.subscribeToMessages('conv1', cb, 'alice', 'bob');

    for (let i = 0; i < 5 && graphList.mock.calls.length === 0; i++) {
      await Promise.resolve();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(graphList).toHaveBeenCalledWith('conv1', 'bob', 500);
    expect(cb).toHaveBeenLastCalledWith([expect.objectContaining({ id: 'logged-1', text: 'from graph' })]);
  });

  it('does not let an older graph snapshot erase a message already echoed locally', async () => {
    let finishGraphRead!: (messages: any[]) => void;
    graphList.mockReturnValue(new Promise((resolve) => { finishGraphRead = resolve; }));
    const buildSpy = jest
      .spyOn(GunMessageStore.prototype, 'buildMessage')
      .mockResolvedValue(wire);

    const transport = new DirectP2PConversationTransport(mockGun);
    jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockResolvedValue({
      ensureConnected: jest.fn(async () => undefined),
      sendDm: jest.fn(async () => undefined),
      setLedgerHooks: jest.fn(),
      setOnRemoteDm: jest.fn(),
    });
    const cb = jest.fn();
    transport.subscribeToMessages('conv1', cb, 'alice', 'bob');

    await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob', messageId: wire.id });
    expect(cb).toHaveBeenLastCalledWith([expect.objectContaining({ id: wire.id, text: 'hello' })]);

    finishGraphRead([]);
    await Promise.resolve();
    expect(cb).toHaveBeenLastCalledWith([expect.objectContaining({ id: wire.id, text: 'hello' })]);

    buildSpy.mockRestore();
  });

  it('starts the graph write first, shows an inbound message without waiting, and resolves once durable', async () => {
    let finishPersist!: () => void;
    const persisted = new Promise<void>((resolve) => { finishPersist = resolve; });
    graphRecord.mockReturnValue(persisted);
    const transport = new DirectP2PConversationTransport(mockGun);
    const publishSpy = jest.spyOn(
      transport as unknown as { pushLiveMessage: (conversationId: string, message: unknown) => void },
      'pushLiveMessage',
    );

    const receive = (
      transport as unknown as {
        persistAndPublishRemoteMessage: (
          conversationId: string,
          localUserId: string,
          otherUserId: string,
          remoteWire: typeof wire,
        ) => Promise<void>;
      }
    ).persistAndPublishRemoteMessage('conv1', 'alice', 'bob', { ...wire, senderId: 'bob' });

    let settled = false;
    void receive.then(() => { settled = true; });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(graphRecord).toHaveBeenCalledWith('conv1', 'bob', expect.objectContaining({
      id: wire.id, senderId: 'bob', text: wire.text,
    }));
    // Shown while the write is still in flight (arrival must not wait for the core's write queue).
    expect(publishSpy).toHaveBeenCalledWith(
      'conv1',
      expect.objectContaining({ id: wire.id, senderId: 'bob', text: wire.text }),
    );
    expect(graphRecord.mock.invocationCallOrder[0]!).toBeLessThan(publishSpy.mock.invocationCallOrder[0]!);
    expect(settled).toBe(false);

    finishPersist();
    await receive;
    expect(settled).toBe(true);
  });

  it('a later graph row under the same id replaces the cached copy', async () => {
    graphList.mockResolvedValue([{ id: 'same', senderId: 'bob', text: 'new', timestamp: new Date().toISOString() }]);
    const transport = new DirectP2PConversationTransport(mockGun);
    jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockResolvedValue({
      ensureConnected: jest.fn(async () => undefined),
      setLedgerHooks: jest.fn(),
      setOnRemoteDm: jest.fn(),
    });
    const cb = jest.fn();
    (transport as unknown as { mergeLiveMessages: (id: string, messages: any[]) => void }).mergeLiveMessages('conv1', [{
      id: 'same', senderId: 'bob', text: 'old', timestamp: new Date(), readBy: [], channel: 'public',
    }]);
    transport.subscribeToMessages('conv1', cb, 'alice', 'bob');
    for (let i = 0; i < 5 && cb.mock.calls.length < 2; i++) await Promise.resolve();
    expect(cb).toHaveBeenLastCalledWith([expect.objectContaining({ id: 'same', text: 'new' })]);
  });
  it('looks up a peer\'s keys once, not before every send and every decrypt (OPEN-66)', async () => {
    const getPublicUser = jest.fn(async () => ({ pub: 'pub_bob', epub: 'epub_bob' }));
    const transport = new DirectP2PConversationTransport({ ...mockGun, getPublicUser } as unknown as WebGunService);
    const keys = transport as unknown as {
      getUserPub: (id: string) => Promise<string>;
      getUserEpub: (id: string) => Promise<string | undefined>;
    };
    // Opening the conversation, two sends and a decrypt; the first two race like the real boot.
    const [pub, epub] = await Promise.all([keys.getUserPub('bob'), keys.getUserEpub('bob')]);
    expect(await keys.getUserPub('bob')).toBe(pub);
    expect(await keys.getUserPub('bob')).toBe('pub_bob');
    expect(await keys.getUserEpub('bob')).toBe(epub);
    expect(epub).toBe('epub_bob');
    expect(getPublicUser).toHaveBeenCalledTimes(1);
  });

  it('keeps asking for an epub the peer has not published yet', async () => {
    const getPublicUser = jest.fn()
      .mockResolvedValueOnce({ pub: 'pub_bob' })
      .mockResolvedValue({ pub: 'pub_bob', epub: 'epub_bob' });
    const transport = new DirectP2PConversationTransport({ ...mockGun, getPublicUser } as unknown as WebGunService);
    const keys = transport as unknown as { getUserEpub: (id: string) => Promise<string | undefined> };
    expect(await keys.getUserEpub('bob')).toBe('epub_bob');
    expect(getPublicUser).toHaveBeenCalledTimes(2);
  });

  // 2026-11-30 (phone-path/26, native-app/45): a phone killed right after Send kept the message but
  // never delivered it, because what was still to deliver lived only in memory.
  describe('DM outbox', () => {
    const setUp = (sendDm: () => Promise<undefined>, acked: boolean, mailboxAccepts: boolean) => {
      const transport = new DirectP2PConversationTransport(mockGun);
      jest.spyOn(transport as unknown as { sessionFor: () => Promise<unknown> }, 'sessionFor').mockResolvedValue({
        sendDm,
        waitForDmAck: jest.fn(async () => acked),
        setLedgerHooks: jest.fn(),
        setOnRemoteDm: jest.fn(),
      });
      jest.spyOn(transport as unknown as { hasOpenLink: () => boolean }, 'hasOpenLink').mockReturnValue(true);
      const onUndeliverable = jest.fn(async () => mailboxAccepts);
      transport.setUndeliverableHandler(onUndeliverable);
      const outboxDone = jest.fn(async (_ids: string[]) => undefined);
      const listOutbox = jest.fn(async () => [] as any[]);
      transport.setMessageLogHooks({ recordMessage: graphRecord, listMessages: graphList, listOutbox, outboxDone });
      return { transport, onUndeliverable, outboxDone, listOutbox };
    };
    let buildSpy: jest.SpyInstance;

    beforeEach(() => {
      jest.useFakeTimers();
      buildSpy = jest.spyOn(GunMessageStore.prototype, 'buildMessage').mockResolvedValue(wire);
    });

    afterEach(() => {
      buildSpy.mockRestore();
      jest.useRealTimers();
    });

    it('saves the "still to deliver" record with the message and clears it once the other app acks', async () => {
      const { transport, outboxDone } = setUp(async () => undefined, true, true);
      await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
      expect(graphRecord.mock.calls[0]![3]).toEqual(expect.objectContaining({ otherUserId: 'bob', wire }));
      await jest.advanceTimersByTimeAsync(0);
      expect(outboxDone).toHaveBeenCalledWith([wire.id]);
      transport.stopOutboxResend();
    });

    it('clears it once the mailbox stored the message, and keeps it when the mailbox did not', async () => {
      const mailed = setUp(() => Promise.reject(new Error('no link')), false, true);
      await mailed.transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
      await jest.advanceTimersByTimeAsync(0);
      expect(mailed.outboxDone).toHaveBeenCalledWith([wire.id]);

      const failed = setUp(() => Promise.reject(new Error('no link')), false, false);
      await failed.transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
      await jest.advanceTimersByTimeAsync(10_000);
      expect(failed.onUndeliverable).toHaveBeenCalled();
      expect(failed.outboxDone).not.toHaveBeenCalled();
    });

    it('does not clear a record before the write holding it is done', async () => {
      let finishSave: () => void = () => undefined;
      graphRecord.mockImplementation(() => new Promise<void>((resolve) => { finishSave = resolve; }));
      const { transport, outboxDone } = setUp(async () => undefined, true, true);
      const sending = transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
      await jest.advanceTimersByTimeAsync(0);
      expect(outboxDone).not.toHaveBeenCalled();
      finishSave();
      await sending;
      await jest.advanceTimersByTimeAsync(0);
      expect(outboxDone).toHaveBeenCalledWith([wire.id]);
    });

    it('does not show a message as sent before it is stored on this phone', async () => {
      let finishSave: () => void = () => undefined;
      graphRecord.mockImplementation(() => new Promise<void>((resolve) => { finishSave = resolve; }));
      const { transport } = setUp(async () => undefined, true, true);
      const state = () => (transport as unknown as { liveMessagesByConversation: Map<string, Array<{ deliveryState?: string }>> })
        .liveMessagesByConversation.get('conv1')?.[0]?.deliveryState;
      const sending = transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob', messageId: wire.id });
      await jest.advanceTimersByTimeAsync(0);
      expect(state()).toBe('sending');
      finishSave();
      await sending;
      await jest.advanceTimersByTimeAsync(0);
      expect(state()).toBe('sent');
    });

    it('shows a message it goes on trying to send as queued, at once and after the first tries, never as failed', async () => {
      const { transport, onUndeliverable } = setUp(() => Promise.reject(new Error('no link')), false, false);
      let giveUp: (stored: boolean) => void = () => undefined;
      onUndeliverable.mockImplementation(() => new Promise<boolean>((resolve) => { giveUp = resolve; }));
      const state = () => (transport as unknown as { liveMessagesByConversation: Map<string, Array<{ deliveryState?: string }>> })
        .liveMessagesByConversation.get('conv1')?.[0]?.deliveryState;
      await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob', messageId: wire.id });
      await jest.advanceTimersByTimeAsync(0);
      expect(state()).toBe('queued');
      giveUp(false);
      await jest.advanceTimersByTimeAsync(0);
      expect(state()).toBe('queued');
    });

    it('sends what is still to deliver again at start and every minute, quietly, until it is done', async () => {
      const { transport, onUndeliverable, outboxDone, listOutbox } = setUp(
        () => Promise.reject(new Error('no link')), false, false,
      );
      const record = {
        conversationId: 'conv1', otherUserId: 'bob', senderId: 'alice', text: 'hello', channel: 'public',
        wire, createdAt: Date.now() - 5_000,
      };
      listOutbox.mockResolvedValue([record]);

      expect(await transport.resendOutbox()).toBe(1);
      await jest.advanceTimersByTimeAsync(0);
      expect(onUndeliverable).toHaveBeenLastCalledWith(wire, 'conv1', 'bob', undefined, { quiet: true });
      expect(outboxDone).not.toHaveBeenCalled();

      onUndeliverable.mockResolvedValue(true);
      await jest.advanceTimersByTimeAsync(60_000);
      expect(onUndeliverable).toHaveBeenCalledTimes(2);
      expect(outboxDone).toHaveBeenCalledWith([wire.id]);
      transport.stopOutboxResend();
    });

    it('leaves a message whose delivery is under way to that delivery', async () => {
      const { transport, onUndeliverable, listOutbox } = setUp(() => new Promise<undefined>(() => undefined), true, false);
      await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
      listOutbox.mockResolvedValue([{
        conversationId: 'conv1', otherUserId: 'bob', senderId: 'alice', text: 'hello', channel: 'public',
        wire, createdAt: Date.now(),
      }]);
      expect(await transport.resendOutbox()).toBe(0);
      transport.stopOutboxResend();
      expect(onUndeliverable).not.toHaveBeenCalled();
    });

    it('asked again during a delivery that then fails, it tries once more at once', async () => {
      let fail: (error: Error) => void = () => undefined;
      const { transport, onUndeliverable, listOutbox } = setUp(() => new Promise<undefined>((_, reject) => { fail = reject; }), true, false);
      await transport.sendMessage('conv1', 'alice', 'hello', { otherUserId: 'bob' });
      listOutbox.mockResolvedValue([{
        conversationId: 'conv1', otherUserId: 'bob', senderId: 'alice', text: 'hello', channel: 'public',
        wire, createdAt: Date.now(),
      }]);
      expect(await transport.resendOutbox()).toBe(0); // a link to somebody came up
      fail(new Error('WebRTC connection timeout'));
      await jest.advanceTimersByTimeAsync(10);
      expect(onUndeliverable).toHaveBeenCalledTimes(1);
      expect(listOutbox).toHaveBeenCalledTimes(2);
      fail(new Error('WebRTC connection timeout')); // the second try fails too: now it is left to the next minute
      await jest.advanceTimersByTimeAsync(10);
      expect(onUndeliverable).toHaveBeenCalledTimes(2);
      expect(listOutbox).toHaveBeenCalledTimes(2);
      transport.stopOutboxResend();
    });
  });
});
