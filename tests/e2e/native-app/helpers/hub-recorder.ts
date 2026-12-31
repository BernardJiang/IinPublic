/**
 * Stands between the phones and the test hub and notes when each phone used the network for it: one line for each
 * request and one a second for each open connection that carried anything. No contents, no ids: a path keeps its words only.
 */
import * as fs from 'fs';
import * as net from 'net';

export type HubLine = { at: number; ip: string; kind: 'request' | 'bytes' | 'open' | 'close'; what?: string; up?: number; down?: number };

/** `GET /api/mailbox/<id>/wait`: the words of a path, never an id, a value or a query. */
export function withoutIds(method: string, target: string): string {
  const words = target.split('?')[0]!.split('/').map((part) => (/^[a-z][a-z0-9.]{0,2}$|^[a-z]+(-[a-z]+)*$/.test(part) || !part ? part : '<id>'));
  return `${method} ${words.join('/')}`;
}

export async function startHubRecorder(options: { port: number; hubPort: number; file: string }): Promise<{ lines: HubLine[]; close: () => void }> {
  const lines: HubLine[] = [];
  const out = fs.createWriteStream(options.file, { flags: 'a' });
  const note = (line: HubLine): void => { lines.push(line); out.write(`${JSON.stringify(line)}\n`); };
  const sockets = new Set<net.Socket>();
  const server = net.createServer((phone) => {
    const ip = (phone.remoteAddress ?? '').replace('::ffff:', '');
    const hub = net.connect(options.hubPort, '127.0.0.1');
    let [up, down, timer]: [number, number, NodeJS.Timeout | undefined] = [0, 0, undefined];
    const count = (sent: number, received: number): void => {
      up += sent; down += received;
      timer ??= setTimeout(() => { note({ at: Date.now(), ip, kind: 'bytes', up, down }); [up, down, timer] = [0, 0, undefined]; }, 1_000);
    };
    sockets.add(phone); sockets.add(hub);
    note({ at: Date.now(), ip, kind: 'open' });
    phone.on('data', (data) => {
      const request = /^([A-Z]{3,7}) (\/\S*) HTTP\/1\.1\r\n/.exec(data.toString('latin1', 0, 2_000));
      if (request) note({ at: Date.now(), ip, kind: 'request', what: withoutIds(request[1]!, request[2]!) });
      count(data.length, 0);
    });
    hub.on('data', (data) => count(0, data.length));
    phone.pipe(hub); hub.pipe(phone);
    const end = (): void => { phone.destroy(); hub.destroy(); sockets.delete(phone); sockets.delete(hub); };
    phone.on('error', end); hub.on('error', end); hub.on('close', end);
    phone.on('close', () => { note({ at: Date.now(), ip, kind: 'close' }); end(); });
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(options.port, '0.0.0.0', resolve); });
  return { lines, close: () => { server.close(); sockets.forEach((socket) => socket.destroy()); out.end(); } };
}
