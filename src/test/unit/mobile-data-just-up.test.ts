/**
 * A phone has just left its Wi-Fi and dials over mobile data (PH-1, 2026-12-31, native-app/65). Two things made the
 * first attempts wait their full 25 s: the names of our address servers were looked up through the network that was
 * gone, and an address that did not answer within 0.75 s was never tried again.
 */
import dgram from 'dgram';
import dns from 'dns';
import os from 'os';

/* eslint-disable @typescript-eslint/no-explicit-any */
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('the names of the address servers', () => {
  const asked: string[] = [];
  let answer: (name: string, options: any) => Promise<any>;
  const real = dns.promises.lookup;
  const find = (name: string, family = 4): Promise<any> => dns.promises.lookup(name, { family });

  beforeAll(async () => {
    (dns.promises as any).lookup = (name: string, options: any) => { asked.push(name); return answer(name, options); };
    const { installServerAddresses, rememberServer } = await import('../../node-app/server-addresses');
    installServerAddresses();
    for (const url of ['stun:stun.example.org:19302', 'turn:relay.example.org:3478?transport=tcp']) rememberServer(url);
  });
  afterAll(() => { (dns.promises as any).lookup = real; });

  it('are looked up as usual, and taken from memory when the answer is late or there is none', async () => {
    answer = async (_name, { family }) => ({ address: family === 6 ? '2001:db8::1' : '198.51.100.1', family });
    expect(await find('stun.example.org')).toEqual({ address: '198.51.100.1', family: 4 });
    expect(await find('relay.example.org')).toEqual({ address: '198.51.100.1', family: 4 });

    let late!: (found: unknown) => void;
    answer = () => new Promise((resolve) => { late = resolve; });
    const started = Date.now();
    expect(await find('stun.example.org')).toEqual({ address: '198.51.100.1', family: 4 });
    expect(Date.now() - started).toBeLessThan(1_000);
    // The late answer counts from then on.
    late({ address: '198.51.100.2', family: 4 });
    await wait(0);
    answer = async () => { throw new Error('EAI_AGAIN'); };
    expect(await find('stun.example.org')).toEqual({ address: '198.51.100.2', family: 4 });
    // Never found in this family: that is the answer.
    await expect(find('stun.example.org', 6)).rejects.toThrow('EAI_AGAIN');
  });

  it('are the only ones that are remembered', async () => {
    answer = async () => ({ address: '203.0.113.1', family: 4 });
    await find('somebody.example.org');
    answer = async () => { throw new Error('ENOTFOUND'); };
    await expect(find('somebody.example.org')).rejects.toThrow('ENOTFOUND');
    expect(asked).toContain('somebody.example.org');
  });
});

describe('two phones whose packets reach each other only after a while', () => {
  it('are connected soon after, not never', async () => {
    const { __test: { NodeRTCPeerConnection } } = await import('../../node-app/werift-webrtc');
    const real = dgram.Socket.prototype.send;
    let through = false;
    (dgram.Socket.prototype as any).send = function send(this: dgram.Socket, ...args: any[]) {
      if (through) return (real as any).apply(this, args);
      const done = args.at(-1);
      if (typeof done === 'function') setImmediate(() => done(null, 0));
      return undefined;
    };
    const [a, b] = [new NodeRTCPeerConnection({ iceServers: [] }), new NodeRTCPeerConnection({ iceServers: [] })] as any[];
    try {
      a.onicecandidate = ({ candidate }: any) => { if (candidate) void b.addIceCandidate(candidate).catch(() => undefined); };
      b.onicecandidate = ({ candidate }: any) => { if (candidate) void a.addIceCandidate(candidate).catch(() => undefined); };
      const channel = a.createDataChannel('test');
      const open = new Promise<void>((resolve) => { channel.onopen = () => resolve(); });
      await a.setLocalDescription(await a.createOffer());
      await b.setRemoteDescription(a.localDescription);
      await b.setLocalDescription(await b.createAnswer());
      await a.setRemoteDescription(b.localDescription);
      await wait(4_000); // every pair has been given up once
      through = true;
      const started = Date.now();
      await Promise.race([open, wait(8_000)]);
      expect(channel.readyState).toBe('open');
      expect(Date.now() - started).toBeLessThan(5_000);
    } finally {
      (dgram.Socket.prototype as any).send = real;
      await Promise.all([a.close(), b.close()]);
    }
  }, 30_000);
});

describe('a phone that leaves the Wi-Fi its link runs over', () => {
  it('gives the path up at once, although nothing it sends there fails', async () => {
    const { __test: { NodeRTCPeerConnection } } = await import('../../node-app/werift-webrtc');
    const real = dgram.Socket.prototype.send;
    const [a, b] = [new NodeRTCPeerConnection({ iceServers: [] }), new NodeRTCPeerConnection({ iceServers: [] })] as any[];
    try {
      a.onicecandidate = ({ candidate }: any) => { if (candidate) void b.addIceCandidate(candidate).catch(() => undefined); };
      b.onicecandidate = ({ candidate }: any) => { if (candidate) void a.addIceCandidate(candidate).catch(() => undefined); };
      const channel = a.createDataChannel('test');
      const open = new Promise<void>((resolve) => { channel.onopen = () => resolve(); });
      await a.setLocalDescription(await a.createOffer());
      await b.setRemoteDescription(a.localDescription);
      await b.setLocalDescription(await b.createAnswer());
      await a.setRemoteDescription(b.localDescription);
      await open;

      // Another network went: this link's address is still there.
      a.leaveGoneAddresses();
      await wait(300);
      expect(a.connectionState).toBe('connected');

      (dgram.Socket.prototype as any).send = function send(...args: any[]) { const done = args.at(-1); if (typeof done === 'function') setImmediate(() => done(null, 0)); };
      const gone = jest.spyOn(os, 'networkInterfaces').mockReturnValue({});
      try { a.leaveGoneAddresses(); } finally { gone.mockRestore(); }
      await wait(300);
      expect(a.connectionState).toBe('disconnected');
    } finally {
      (dgram.Socket.prototype as any).send = real;
      await Promise.all([a.close(), b.close()]);
    }
  }, 20_000);
});
