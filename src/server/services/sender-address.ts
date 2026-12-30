/**
 * The network address a request came from, as a key for limits; null where it says nothing (this computer itself).
 * Behind the proxy that ends TLS on the same machine, that is the last address it wrote down: earlier ones in the
 * header are whatever the sender claims. One IPv6 connection owns a whole /64 network, so that is the key.
 */
import type { Request } from 'express';
import net from 'node:net';

const isLoopback = (address: string): boolean => address === '::1' || address.startsWith('127.');
const plain = (address: string): string => address.trim().replace(/^::ffff:(?=\d+\.)/i, '');

function ipv6Network(address: string): string {
  const [head = '', tail] = address.split('%')[0]!.split('::');
  const front = head ? head.split(':') : [];
  const back = tail ? tail.split(':') : [];
  const groups = tail === undefined ? front : [...front, ...Array<string>(Math.max(0, 8 - front.length - back.length)).fill('0'), ...back];
  return `${groups.slice(0, 4).map((group) => (parseInt(group, 16) || 0).toString(16)).join(':')}::/64`;
}

export function senderAddress(req: Pick<Request, 'socket' | 'get'>, behindProxy = process.env.IINPUBLIC_TLS_TERMINATED_BY_PROXY === '1'): string | null {
  let address = plain(req.socket?.remoteAddress ?? '');
  if (behindProxy && isLoopback(address)) address = plain(String(req.get('x-forwarded-for') ?? '').split(',').pop() ?? '');
  if (!net.isIP(address) || isLoopback(address)) return null;
  return net.isIPv6(address) ? ipv6Network(address) : address;
}
