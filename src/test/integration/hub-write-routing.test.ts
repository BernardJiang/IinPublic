/**
 * The hub's own Gun and real connections: who gets what (hub-write-routing.ts). The unit test stands in
 * for Gun's mesh; this one shows that Gun calls it the way the code expects.
 */
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import WebSocket from 'ws';
import { attachGun } from '../../server/bootstrap/http-bootstrap';
import { UserKeyRegistry } from '../../server/services/user-key-registry';

/* eslint-disable @typescript-eslint/no-explicit-any */
const rid = () => Math.random().toString(36).slice(2, 11);

class Device {
  readonly got: any[] = [];
  /** Records this device gives out when asked. */
  readonly has = new Map<string, Record<string, unknown>>();
  private constructor(private readonly ws: WebSocket) {}

  static async join(port: number): Promise<Device> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/gun`);
    const device = new Device(ws);
    ws.on('message', (data) => { for (const msg of [JSON.parse(String(data))].flat()) device.hear(typeof msg === 'string' ? JSON.parse(msg) : msg); });
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    device.send({ dam: '?', pid: rid() });
    return device;
  }
  private hear(msg: any): void {
    if (msg.dam) { if (msg.dam === '?' && !msg['@']) this.send({ dam: '?', '@': msg['#'], pid: rid() }); return; }
    this.got.push(msg);
    const own = msg.get && this.has.get(msg.get['#']);
    if (own) this.send({ '@': msg['#'], put: node(msg.get['#'], own) });
  }
  send(msg: any): void { this.ws.send(JSON.stringify({ '#': rid(), ...msg })); }
  read(soul: string, field?: string): void { this.send({ get: { '#': soul, ...(field ? { '.': field } : {}) } }); }
  write(soul: string, fields: Record<string, unknown>): void { this.send({ put: node(soul, fields) }); }
  values(soul: string, field: string): unknown[] { return this.got.map((msg) => msg.put?.[soul]?.[field]).filter((value) => value !== undefined); }
  asked(soul: string): number { return this.got.filter((msg) => msg.get?.['#'] === soul).length; }
  close(): void { this.ws.close(); }
}
const node = (soul: string, fields: Record<string, unknown>) => {
  const at = Date.now();
  return { [soul]: { _: { '#': soul, '>': Object.fromEntries(Object.keys(fields).map((key) => [key, at])) }, ...fields } };
};
const until = async (what: string, done: () => boolean) => {
  for (let i = 0; i < 200; i += 1) { if (done()) return; await new Promise((resolve) => setTimeout(resolve, 20)); }
  throw new Error(`timed out: ${what}`);
};
/** Long enough for a message that is on its way to arrive, before we say that none came. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 250));

describe('the hub\'s Gun passes on only what was asked for', () => {
  let server: Server;
  let port = 0;
  const before = process.env.E2E_GUN_MEMORY_ONLY;
  const devices: Device[] = [];
  const join = async () => { const device = await Device.join(port); devices.push(device); return device; };

  beforeAll(async () => {
    process.env.E2E_GUN_MEMORY_ONLY = '1';
    server = createServer();
    attachGun(server, new UserKeyRegistry());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterEach(() => { devices.splice(0).forEach((device) => device.close()); });
  afterAll(async () => {
    if (before === undefined) delete process.env.E2E_GUN_MEMORY_ONLY; else process.env.E2E_GUN_MEMORY_ONLY = before;
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it('a record reaches its readers, now and when it changes, and nobody else', async () => {
    const [writer, reader, bystander] = [await join(), await join(), await join()];
    writer.write('user-tags/ann', { tags: 'tea' });
    await settle();
    reader.read('user-tags/ann');
    await until('the record', () => reader.values('user-tags/ann', 'tags').includes('tea'));
    writer.write('user-tags/ann', { tags: 'tea, chess' });
    await until('the change', () => reader.values('user-tags/ann', 'tags').includes('tea, chess'));
    await settle();
    expect(bystander.got).toEqual([]);
  });

  it('a signal reaches the one who waits at the channel without another question', async () => {
    const [caller, called, bystander] = [await join(), await join(), await join()];
    called.read('p2p-signal', 'pair-1');
    await settle();
    const at = Date.now();
    caller.send({ put: {
      ...node('p2p-signal', { 'pair-1': { '#': 'p2p-signal/pair-1' } }),
      ...node('p2p-signal/pair-1', { n1: { '#': 'p2p-signal/pair-1/n1' } }),
      ...node('p2p-signal/pair-1/n1', { frame: JSON.stringify({ issuedAt: at }) }),
    } });
    await until('the frame', () => called.values('p2p-signal/pair-1/n1', 'frame').length > 0);
    await settle();
    expect(bystander.got).toEqual([]);
  });

  it('a record only a device has: asked for once, and everyone who asked gets it', async () => {
    const [owner, first, second] = [await join(), await join(), await join()];
    owner.has.set('user-tags/olga', { tags: 'maps' });
    first.read('user-tags/olga');
    second.read('user-tags/olga');
    await until('both answers', () => [first, second].every((device) => device.values('user-tags/olga', 'tags').includes('maps')));
    await settle();
    expect(owner.asked('user-tags/olga')).toBe(1);
  });

  it('after a lost connection the new one gets changes again', async () => {
    const [writer, reader] = [await join(), await join()];
    reader.read('user-tags/ben');
    reader.close();
    const again = await join();
    again.read('user-tags/ben');
    await settle();
    writer.write('user-tags/ben', { tags: 'rain' });
    await until('the change', () => again.values('user-tags/ben', 'tags').includes('rain'));
  });
});
