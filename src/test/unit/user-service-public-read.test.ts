import { AGE_VERIFICATION_PUBLIC_READ_MS, UserService } from '../../server/services/user-service';
import type { GunService } from '../../server/services/gun-service';

/** An embedded node's hub requests give up at this point (embedded-hub-relay-client.ts). */
const EMBEDDED_RELAY_LIMIT_MS = 2_500;

describe('public user read', () => {
  it('stays inside the embedded relay limit for someone with no age-verification record', async () => {
    const getPath = jest.fn(async () => null);
    const service = new UserService({
      getOptional: async (key: string) => (key === 'users/person' ? { id: 'person', stageName: 'Person', pub: 'p', epub: 'e', reputation: {} } : null),
      getPath,
    } as unknown as GunService);

    await service.getUser('person', { viewerId: null });

    const [, , waitMs] = getPath.mock.calls[0] as unknown as [string[], number, number];
    expect(AGE_VERIFICATION_PUBLIC_READ_MS).toBeLessThan(EMBEDDED_RELAY_LIMIT_MS / 2);
    expect(waitMs).toBe(AGE_VERIFICATION_PUBLIC_READ_MS);
  });
});


// 2026-12-03: the age-verification read (500 ms not-found wait for most people) ran after the
// user's own reads (up to 600 ms), so a new user's public read took ~1.1 s.
describe('public user read timing', () => {
  it('starts the age-verification read beside the user\'s own reads', async () => {
    const order: string[] = [];
    const service = new UserService({
      getOptional: async (key: string) => {
        order.push(`start ${key.split('/')[0]}`);
        await new Promise((resolve) => setTimeout(resolve, 30));
        return key === 'users/person' ? { id: 'person', stageName: 'Person', pub: 'p', epub: 'e', reputation: {} } : null;
      },
      getPath: jest.fn(async () => { order.push('start age'); return null; }),
    } as unknown as GunService);

    await service.getUser('person', { viewerId: null });

    expect(order.slice(0, 2)).toEqual(['start age', 'start users']);
  });
});
