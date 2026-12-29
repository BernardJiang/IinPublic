/**
 * The Android service's part for two or more phone nodes on one Wi-Fi: it reports each phone's radios to its
 * node and carries out what the node asks (`POST /api/native/radio`, as `NodeRadioLink.kt` does). A phone that
 * announces itself on the Wi-Fi is found by the others at this computer's own private address, so one phone's
 * node really calls another's over the network, not over loopback.
 */
import * as os from 'node:os';
import type { SpecPhoneNode } from './phone-path-helpers';
import { PHONE_NODE_CORE_TOKEN } from './phone-path-helpers';

type Command = { seq: number; name: string; args: Array<string | number | boolean> };
type Phone = { url: string; live: boolean; announced: { port: number; id: string; room: string } | null; tell(events: unknown[]): Promise<void>; loop: Promise<void> };

const READINESS = {
  permission: true, wifiEnabled: true, locationEnabled: true, bluetoothEnabled: false, bluetoothPermission: false,
  wifiDirect: false, joinByCredential: false, ble: false,
};

/** This computer's address on its private network, or null without one. */
export function privateAddress(): string | null {
  return Object.values(os.networkInterfaces()).flat()
    .find((entry) => entry?.family === 'IPv4' && !entry.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address))?.address ?? null;
}

/** Runs in the page before the app: the part of Android's bridge that makes it hand the search to its node. */
export function androidBridgeInPage(): void {
  (window as any).IinPublicNearby = {
    hasGps: () => true,
    nearbyReadiness: () => JSON.stringify({ permission: true, wifiEnabled: true, locationEnabled: true, bluetoothEnabled: false, ble: false, wifiDirect: false }),
    networkPathState: () => JSON.stringify({ connected: true, validated: true, metered: false, transports: ['wifi'] }),
    openNearbySettings: () => undefined,
  };
}

/** The same on a tablet without a GPS receiver (runs after `androidBridgeInPage`). */
export function noGpsInPage(): void {
  (window as any).IinPublicNearby.hasGps = () => false;
}

export class OneWifi {
  private readonly phones: Phone[] = [];
  private at = 0;

  constructor(private readonly address: string) {}

  join(node: SpecPhoneNode): void {
    const post = async (body: Record<string, unknown>) => (await fetch(`${node.url}/api/native/radio`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${PHONE_NODE_CORE_TOKEN}` },
      body: JSON.stringify(body),
    })).json() as Promise<{ epoch: string; commands: Command[] }>;
    const snapshot = () => ({
      at: (this.at += 1), enabled: true, generation: 0,
      capabilities: { wifiDirect: false, wifiDirectJoinByCredential: false, hostScore: 1 }, readiness: READINESS,
      wifiDirect: { state: 'idle' }, networkPath: { connected: true, transports: ['wifi'] }, measurements: {},
    });
    const phone: Phone = { url: node.url, live: true, announced: null, tell: async (events) => { await post({ events }); }, loop: Promise.resolve() };
    phone.loop = (async () => {
      let epoch = '';
      let ack = 0;
      while (phone.live) {
        try {
          const answer = await post({ snapshot: snapshot(), epoch, ack, waitMs: 500 });
          epoch = answer.epoch;
          for (const command of answer.commands) {
            ack = command.seq;
            if (command.name === 'startLanDiscovery') {
              const [port, id, room] = command.args;
              phone.announced = { port: Number(port), id: String(id), room: String(room) };
              await this.everybodyHears();
            } else if (command.name === 'stopLanDiscovery') phone.announced = null;
          }
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      }
    })();
    this.phones.push(phone);
  }

  async leave(): Promise<void> {
    for (const phone of this.phones) phone.live = false;
    await Promise.all(this.phones.splice(0).map((phone) => phone.loop));
  }

  private async everybodyHears(): Promise<void> {
    for (const listener of this.phones) {
      if (!listener.announced) continue;
      const events = this.phones.filter((other) => other !== listener && other.announced).map((other) => ({
        name: 'iinpublic-nearby-candidate',
        detail: {
          source: 'mdns', transportId: other.announced!.id, endpoint: `http://${this.address}:${other.announced!.port}/gun`,
          capabilities: ['ip', 'gun-websocket', `room-token:${other.announced!.room}`],
        },
      }));
      if (events.length) await listener.tell(events).catch(() => undefined);
    }
  }
}
