import { TechSupportConversationTransport } from '../../web/services/techsupport-conversation-transport';
import { StarGunConversationTransport, type ConversationMessageWire } from '../../web/services/star-gun-conversation-transport';
import type { WebGunService } from '../../web/services/web-gun-service';
import type { Message } from '../../shared/types';

const CHAT = 'conv_support_root_alice';
const saved = (id: string, text: string, timestamp = '2026-01-01T00:00:00.000Z'): Message =>
  ({ id, senderId: 'alice', text, timestamp: new Date(timestamp), channel: 'public', readBy: [], isFromChatbot: false });
const wire = (id: string, text: string, timestamp = '2026-01-02T00:00:00.000Z'): ConversationMessageWire =>
  ({ id, senderId: 'root', text, timestamp, channel: 'public', transport: 'star-gun' });

/** The chat with TechSupport lies on this device only (UI-45): no server is asked for it or told of it. */
describe('TechSupportConversationTransport', () => {
  let store: (messages: Message[]) => void;
  let put: jest.SpyInstance;
  let request: jest.SpyInstance;
  const letter = { post: jest.fn(async () => undefined), forget: jest.fn() };
  const mailbox = { hold: jest.fn((_chat: string, _message: { text: string; timestamp: string }) => letter), resend: jest.fn(async () => 3), stop: jest.fn() };
  let transport: TechSupportConversationTransport;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(StarGunConversationTransport.prototype, 'subscribeToMessages')
      .mockImplementation((_chat, callback) => { store = callback; return () => undefined; });
    put = jest.spyOn(StarGunConversationTransport.prototype, 'putMessageRecord').mockResolvedValue();
    request = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('no server in this chat'));
    transport = new TechSupportConversationTransport({ getStoredPair: () => undefined } as unknown as WebGunService);
    transport.setMailbox(mailbox);
  });
  afterEach(() => {
    expect(request).not.toHaveBeenCalled();
    jest.restoreAllMocks();
  });

  function open(): string[][] {
    const seen: string[][] = [];
    transport.subscribeToMessages(CHAT, (messages) => seen.push(messages.map((one) => one.text)), 'alice');
    return seen;
  }

  it('shows a message that arrives while the chat is open, though the store says nothing', async () => {
    const seen = open();
    store([saved('1', 'my question')]);
    await transport.keep(CHAT, wire('2', 'the answer'));
    expect(seen[seen.length - 1]).toEqual(['my question', 'the answer']);
    // A late word from the store that does not know it yet takes nothing away.
    store([saved('1', 'my question')]);
    expect(seen[seen.length - 1]).toEqual(['my question', 'the answer']);
  });

  it('shows what it has at once when the chat is opened again', async () => {
    open();
    store([saved('1', 'my question')]);
    expect(open()).toEqual([['my question']]);
  });

  it('replaces the greeting after a new name', async () => {
    const seen = open();
    await transport.keep(CHAT, wire('welcome', 'Hello Ann'));
    await transport.keep(CHAT, wire('welcome', 'Hello Bea'));
    expect(seen[seen.length - 1]).toEqual(['Hello Bea']);
  });

  it('notes my message as still to deliver before it saves it, and then sends it', async () => {
    const order: string[] = [];
    mailbox.hold.mockImplementationOnce(() => { order.push('noted'); return letter; });
    put.mockImplementationOnce(async () => { order.push('saved'); });
    letter.post.mockImplementationOnce(async () => { order.push('sent'); });
    const seen = open();
    await transport.sendMessage(CHAT, 'alice', 'my question', { channel: 'known', otherUserId: 'root' });
    expect(order).toEqual(['noted', 'saved', 'sent']);
    expect(mailbox.hold.mock.calls[0]![1].text).toBe('my question');
    expect(seen[seen.length - 1]).toEqual(['my question']);
  });

  it('does not send a message it could not save', async () => {
    put.mockRejectedValueOnce(new Error('disk full'));
    await expect(transport.sendMessage(CHAT, 'alice', 'my question')).rejects.toThrow('disk full');
    expect(letter.forget).toHaveBeenCalled();
    expect(letter.post).not.toHaveBeenCalled();
  });

  it('times my message after the one it answers, whose sender\'s clock runs ahead (BUG-9)', async () => {
    open();
    const theirs = Date.now() + 1_400;
    store([saved('1', 'from the future', new Date(theirs).toISOString())]);
    await transport.sendMessage(CHAT, 'alice', 'ok');
    expect(Date.parse(mailbox.hold.mock.calls[0]![1].timestamp)).toBeGreaterThan(theirs);
  });
});
