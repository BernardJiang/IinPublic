/** @jest-environment node */

// A phone with a SIM keeps addresses that never get a STUN answer. werift 0.24 waited 5 s for each
// offer and answer because of them (BUG-2 / OPEN-126, measured on the PH-1, 2026-12-24).
import { createSocket, type Socket } from 'dgram';
import * as werift from 'werift';
import { __test, weriftIceServers } from '../../node-app/werift-webrtc';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A STUN server on loopback: answers at once, or never. */
async function stunServer(answers: boolean): Promise<{ url: string; asked: () => number; close: () => void }> {
  const W = werift as any;
  const socket: Socket = createSocket('udp4');
  let asked = 0;
  socket.on('message', (raw, from) => {
    const request = W.parseMessage(raw);
    if (!request) return;
    asked += 1;
    if (!answers) return;
    const response = new W.Message(W.methods.BINDING, W.classes.RESPONSE, request.transactionId);
    response.setAttribute('XOR-MAPPED-ADDRESS', ['203.0.113.7', from.port]);
    socket.send(response.bytes, from.port, from.address);
  });
  await new Promise<void>((resolve) => socket.bind(0, '0.0.0.0', () => resolve()));
  return { url: `stun:127.0.0.1:${socket.address().port}`, asked: () => asked, close: () => socket.close() };
}

/** How long a phone's offer takes with this STUN server, what it says, and the addresses that follow. */
async function offer(url: string, listenMs: number): Promise<{ tookMs: number; sdp: string; followed: string }> {
  const pc = new __test.NodeRTCPeerConnection({ iceServers: [{ urls: url }] });
  const followed: string[] = [];
  (pc as any).onicecandidate = (event: any) => { if (event.candidate) followed.push(event.candidate.candidate); };
  pc.createDataChannel('x');
  const started = Date.now();
  await pc.setLocalDescription(await pc.createOffer());
  const tookMs = Date.now() - started;
  const sdp = pc.localDescription!.sdp;
  await new Promise((resolve) => setTimeout(resolve, listenMs));
  await pc.close();
  return { tookMs, sdp, followed: followed.join('\n') };
}

describe('a phone\'s offer goes at once and its addresses follow (BUG-2)', () => {
  jest.setTimeout(30_000);

  it('does not wait for a STUN server that never answers', async () => {
    const server = await stunServer(false);
    const { tookMs, sdp, followed } = await offer(server.url, 1_000);
    expect(server.asked()).toBeGreaterThan(0);
    expect(tookMs).toBeLessThan(1_000);
    expect(`${sdp}\n${followed}`).toMatch(/ typ host/);
    server.close();
  });

  it('sends the address the server names, too', async () => {
    const server = await stunServer(true);
    const { tookMs, sdp, followed } = await offer(server.url, 1_000);
    expect(tookMs).toBeLessThan(1_000);
    expect(`${sdp}\n${followed}`).toMatch(/203\.0\.113\.7 \d+ typ srflx/);
    server.close();
  });
});

// 1.0.429 used up the production relay's 64 ports in minutes: a port over TCP and one over UDP for
// every attempt, the UDP one kept by the server for 10 minutes (2026-12-24).
describe('a phone takes one relay port per connection', () => {
  it('uses the first relay address only, and every STUN address', () => {
    expect(weriftIceServers([
      { urls: ['stun:a:3478', 'stun:b:3478'] },
      { urls: ['turn:r:3478?transport=tcp', 'turn:r:3478?transport=udp'], username: 'u', credential: 'c' },
      { urls: 'turns:other:5349', username: 'u', credential: 'c' },
    ])).toEqual([
      { urls: 'stun:a:3478' }, { urls: 'stun:b:3478' },
      { urls: 'turn:r:3478?transport=tcp', username: 'u', credential: 'c' },
    ]);
  });
});
