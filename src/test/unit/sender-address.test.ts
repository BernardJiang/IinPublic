import { MailboxSenderLimits } from '../../server/services/mailbox-sender-limits';
import { senderAddress } from '../../server/services/sender-address';

const from = (remoteAddress: string | undefined, forwarded?: string) =>
  ({ socket: { remoteAddress }, get: (name: string) => (name === 'x-forwarded-for' ? forwarded : undefined) }) as never;

describe('the address a request came from', () => {
  it('is the last one the proxy on this machine wrote, whatever the sender claims', () => {
    expect(senderAddress(from('127.0.0.1', '1.2.3.4, 203.0.113.7'), true)).toBe('203.0.113.7');
    expect(senderAddress(from('::ffff:127.0.0.1', '203.0.113.7'), true)).toBe('203.0.113.7');
    expect(senderAddress(from('198.51.100.1', '203.0.113.7'), true)).toBe('198.51.100.1'); // not from the proxy
    expect(senderAddress(from('198.51.100.1', '203.0.113.7'), false)).toBe('198.51.100.1');
  });

  it('is nothing for this computer itself, or when it is not an address', () => {
    for (const [remote, forwarded] of [['127.0.0.1', undefined], ['::1', undefined], [undefined, undefined], ['127.0.0.1', 'unknown'], ['127.0.0.1', '127.0.0.1']] as const) {
      expect(senderAddress(from(remote, forwarded), true)).toBeNull();
    }
  });

  it('is the whole network of an IPv6 connection', () => {
    const one = senderAddress(from('2001:db8:1:2:aaaa::1'), false);
    expect(one).toBe('2001:db8:1:2::/64');
    expect(senderAddress(from('2001:0db8:0001:0002:ffff:1:2:3'), false)).toBe(one);
    expect(senderAddress(from('2001:db8:1:3::1'), false)).not.toBe(one);
    expect(senderAddress(from('2001:db8::1'), false)).toBe('2001:db8:0:0::/64');
    expect(senderAddress(from('::ffff:198.51.100.1'), false)).toBe('198.51.100.1');
  });
});

it('a message that has expired counts no longer', () => {
  const limits = new MailboxSenderLimits(1, 10);
  limits.add('a', 'bob', 'm1', 1_000);
  expect(limits.allows('a', 'bob', 'm2', 999)).toBe(false);
  expect(limits.allows('a', 'bob', 'm2', 1_000)).toBe(true);
});
