/** @jest-environment node */

// BUG-2 / OPEN-126: two phones on mobile data that can meet only through the relay stayed in
// `checking` for good (1.0.344, werift 0.24, 2026-12-09). Both ends are the phone node's own
// connection, allowed nothing but their relay address, against the project's own TURN relay, which
// here refuses private addresses as the production one does (`denied-peer-ip`): each phone names its
// own private address first.
import { createSocket } from 'dgram';
import { createServer, type AddressInfo, type Socket } from 'net';
import {
  LocalLinkTurnRelay, decodeXorAddress, encodeStunMessage, longTermKey, parseStunMessage, type LocalLinkRelayInfo,
} from '../../server/services/local-link-turn-relay';
import { __test } from '../../node-app/werift-webrtc';

/* eslint-disable @typescript-eslint/no-explicit-any */

const PRIVATE_ADDRESS = '10.20.30.40';
const [CREATE_PERMISSION, CHANNEL_BIND, ERROR, XOR_PEER_ADDRESS, ERROR_CODE] = [0x008, 0x009, 0x110, 0x0012, 0x0009];

/** The signed "403 Forbidden IP" for a request that names the private address. */
function refusal(packet: Buffer, info: LocalLinkRelayInfo): Buffer | null {
  const request = parseStunMessage(packet);
  if (!request || ![CREATE_PERMISSION, CHANNEL_BIND].includes(request.method)) return null;
  const peer = request.attributes.find((attribute) => attribute.type === XOR_PEER_ADDRESS);
  if (!peer || decodeXorAddress(peer.value)?.address !== PRIVATE_ADDRESS) return null;
  return encodeStunMessage({
    method: request.method, cls: ERROR, transactionId: request.transactionId,
    attributes: [{ type: ERROR_CODE, value: Buffer.concat([Buffer.from([0, 0, 4, 3]), Buffer.from('Forbidden IP')]) }],
    key: longTermKey(info.username, 'iinpublic-local-link', info.credential),
  });
}

/** TURN over TCP in front of a relay that speaks UDP, as phones reach the production one; each packet takes `delayMs`. */
async function tcpFront(info: LocalLinkRelayInfo, relayPort: number, delayMs: number): Promise<{ port: number; refused: () => number; close: () => void }> {
  let refused = 0;
  const open = new Set<Socket>();
  const server = createServer((socket) => {
    open.add(socket);
    const udp = createSocket('udp4');
    let buffered = Buffer.alloc(0);
    const answer = (packet: Buffer): void => {
      const padded = Buffer.concat([packet, Buffer.alloc((4 - (packet.length % 4)) % 4)]);
      setTimeout(() => { if (!socket.destroyed) socket.write(padded); }, delayMs);
    };
    udp.on('message', answer);
    socket.on('data', (chunk) => {
      buffered = Buffer.concat([buffered, chunk]);
      while (buffered.length >= 4) {
        const channelData = buffered[0]! >= 0x40;
        const length = buffered.readUInt16BE(2) + (channelData ? 4 : 20);
        const framed = Math.ceil(length / 4) * 4;
        if (buffered.length < framed) return;
        const packet = Buffer.from(buffered.subarray(0, length));
        buffered = buffered.subarray(framed);
        const no = channelData ? null : refusal(packet, info);
        if (no) { refused += 1; answer(no); continue; }
        setTimeout(() => { if (open.has(socket)) udp.send(packet, relayPort, '127.0.0.1'); }, delayMs);
      }
    });
    socket.on('error', () => undefined);
    socket.on('close', () => { open.delete(socket); udp.close(); });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: (server.address() as AddressInfo).port, refused: () => refused, close: () => { for (const socket of open) socket.destroy(); server.close(); } };
}

type Meeting = { transport: 'udp' | 'tcp'; delayMs?: number; /** How long the signals of the answering phone take. */ answerMs?: number };

/** What the answering phone hears from the other one, and the kinds of address each had. */
async function meet({ transport, delayMs = 0, answerMs = 0 }: Meeting): Promise<{ heard: string; tookMs: number; kinds: string[]; refused: boolean }> {
  const relay = new LocalLinkTurnRelay('127.0.0.1');
  const info = await relay.start();
  const relayPort = Number(info.urls[0]!.split(':')[2]!.split('?')[0]);
  const front = transport === 'tcp' ? await tcpFront(info, relayPort, delayMs) : null;
  const urls = front ? `turn:127.0.0.1:${front.port}?transport=tcp` : info.urls[0]!;
  const phone = (): any => {
    const pc = new __test.NodeRTCPeerConnection({ iceServers: [{ urls, username: info.username, credential: info.credential }] }) as any;
    pc.setConfiguration({ ...pc.getConfiguration(), iceTransportPolicy: 'relay' });
    return pc;
  };
  const [caller, callee] = [phone(), phone()];
  const kinds = new Set<string>();
  const pass = (from: any, to: any, waitMs: number): void => {
    const tell = (candidate: any): void => { setTimeout(() => { void to.addIceCandidate(candidate).catch(() => undefined); }, waitMs); };
    from.onicecandidate = ({ candidate }: any) => {
      if (!candidate) return;
      kinds.add(candidate.candidate.split(' ')[7]);
      tell({ ...candidate, candidate: `candidate:7 1 udp 2130706431 ${PRIVATE_ADDRESS} 5000 typ host` });
      tell(candidate);
    };
  };
  pass(caller, callee, 0);
  pass(callee, caller, answerMs);
  const started = Date.now();
  const channel = caller.createDataChannel('x');
  channel.onopen = () => channel.send('hello');
  let timer: NodeJS.Timeout | undefined;
  try {
    const heard = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve(`nothing (${caller.iceConnectionState}/${callee.iceConnectionState})`), 20_000);
      callee.ondatachannel = (event: any) => { event.channel.onmessage = (message: any) => resolve(String(message.data)); };
    });
    await caller.setLocalDescription(await caller.createOffer());
    await callee.setRemoteDescription(caller.localDescription);
    await callee.setLocalDescription(await callee.createAnswer());
    await new Promise((resolve) => setTimeout(resolve, answerMs));
    await caller.setRemoteDescription(callee.localDescription);
    return { heard: await heard, tookMs: Date.now() - started, kinds: [...kinds], refused: !!front?.refused() };
  } finally {
    clearTimeout(timer);
    await Promise.all([caller.close(), callee.close()]);
    front?.close();
    relay.stop();
  }
}

describe('two phones that can meet only through the relay', () => {
  jest.setTimeout(60_000);

  it.each<[string, Meeting]>([
    ['over UDP', { transport: 'udp' }],
    ['over TCP, as phones reach the production relay', { transport: 'tcp' }],
    ['over TCP on a slow line', { transport: 'tcp', delayMs: 150 }],
    ['over TCP when the answer takes 4 s', { transport: 'tcp', delayMs: 50, answerMs: 4_000 }],
  ])('connect %s', async (_name, meeting) => {
    const met = await meet(meeting);
    expect(met).toMatchObject({ heard: 'hello', kinds: ['relay'], refused: meeting.transport === 'tcp' });
  });
});
