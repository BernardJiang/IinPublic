/**
 * BUG-2 / OPEN-126: on mobile data packets get lost and overtake each other. With werift 0.24.4 the
 * DTLS handshake of a phone's link then hung for good: ICE was connected on both sides, no channel
 * ever opened, and the first Talk waited until the whole attempt timed out (two phones on mobile
 * data, 2026-12-24). A round trip over 500 ms also failed the link. Client and server are werift's
 * own, joined by a line that loses, delays and reorders what they send.
 */
import * as path from 'path';

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-var-requires */
const LIB = path.dirname(path.dirname(path.dirname(require.resolve('werift'))));
const { DtlsClient } = require(path.join(LIB, 'dtls/src/client.js'));
const { DtlsServer } = require(path.join(LIB, 'dtls/src/server.js'));
const { RTCDtlsTransport } = require(path.join(LIB, 'webrtc/src/transport/dtls.js'));

type Line = { delayMs: number; jitterMs?: number; lossPercent?: number; seed?: number };

async function handshake({ delayMs, jitterMs = 0, lossPercent = 0, seed = 1 }: Line): Promise<string> {
  let state = seed;
  const random = (): number => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
  const end = (): any => ({
    onData: () => undefined,
    async send(data: Buffer) {
      const copy = Buffer.from(data);
      if (random() * 100 < lossPercent) return;
      setTimeout(() => this.other.onData(copy), delayMs + random() * jitterMs);
    },
    close: () => undefined,
  });
  const [a, b] = [end(), end()];
  a.other = b;
  b.other = a;
  const options = (cert: any, transport: any) => ({
    cert: cert.certPem, key: cert.privateKey, signatureHash: cert.signatureHash, transport, srtpProfiles: [], extendedMasterSecret: true,
  });
  const client = new DtlsClient(options(await RTCDtlsTransport.SetupCertificate(), a));
  const server = new DtlsServer({ ...options(await RTCDtlsTransport.SetupCertificate(), b), certificateRequest: true });
  // werift marks the whole link failed on the first error, even if the handshake then goes on.
  const failed = new Promise<string>((resolve) => {
    client.onError.once((error: any) => resolve(`client error ${error?.message ?? error}`));
    server.onError.once((error: any) => resolve(`server error ${error?.message ?? error}`));
  });
  const connected = Promise.all([new Promise<void>((r) => client.onConnect.once(() => r())), new Promise<void>((r) => server.onConnect.once(() => r()))]);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<string>((resolve) => { timer = setTimeout(() => resolve('never connected'), 15_000); });
  void client.connect().catch(() => undefined);
  try {
    return await Promise.race([connected.then(() => 'connected'), failed, late]);
  } finally {
    clearTimeout(timer);
    a.send = b.send = async () => undefined;
    client.close?.();
    server.close?.();
  }
}

describe('the DTLS handshake of a phone\'s link on a bad line', () => {
  it('connects when a round trip takes longer than the first resend', async () => {
    expect(await Promise.all([260, 400, 800].map((delayMs) => handshake({ delayMs })))).toEqual(['connected', 'connected', 'connected']);
  }, 30_000);

  it('connects when packets overtake each other', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => handshake({ delayMs: 150, jitterMs: 400, seed: 10 + i })));
    expect(results).toEqual(Array.from({ length: 10 }, () => 'connected'));
  }, 30_000);

  it('connects when one packet in ten is lost', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => handshake({ delayMs: 100, jitterMs: 50, lossPercent: 10, seed: 30 + i })));
    expect(results).toEqual(Array.from({ length: 10 }, () => 'connected'));
  }, 30_000);
});
