import { generateKeyPairSync } from 'node:crypto';
import { userIdForKeys } from '../../../src/shared/user-key-id';

/**
 * An init script for a new user whose ID comes before (`lowest`) or after (`highest`) everybody else's: the lower ID
 * opens a connection, and some tests need to know who that is. An ID is computed from its owner's keys, so the script
 * gives the page keys that lead to such an ID when it makes its first pair.
 */
export function userWithId(place: 'lowest' | 'highest'): string {
  const pair = () => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
  const pub = (key: JsonWebKey) => `${key.x}.${key.y}`;
  const wanted = place === 'lowest' ? '000' : 'fff';
  const signing = pair();
  let encrypting = pair();
  while (!userIdForKeys({ pub: pub(signing), epub: pub(encrypting) }).startsWith(wanted)) encrypting = pair();
  return `(${givePageKeys.toString()})(${JSON.stringify({ ECDSA: signing, ECDH: encrypting })});`;
}

function givePageKeys(keys: Record<string, JsonWebKey | undefined>): void {
  const generateKey = SubtleCrypto.prototype.generateKey as (this: SubtleCrypto, ...args: unknown[]) => Promise<unknown>;
  (SubtleCrypto.prototype as { generateKey: unknown }).generateKey = async function chosen(
    this: SubtleCrypto, algorithm: { name?: string }, extractable: boolean, usages: KeyUsage[],
  ) {
    const name = algorithm.name ?? '';
    const jwk = keys[name];
    // Only the user's own two keys are made extractable with just these usages (Gun's SEA.pair).
    if (!jwk || !extractable || usages.join() !== (name === 'ECDSA' ? 'sign,verify' : 'deriveKey')) {
      return generateKey.call(this, algorithm, extractable, usages);
    }
    keys[name] = undefined;
    const curve = { name, namedCurve: 'P-256' };
    const { kty, crv, x, y, d } = jwk;
    return {
      privateKey: await this.importKey('jwk', { kty, crv, x, y, d }, curve, true, [name === 'ECDSA' ? 'sign' : 'deriveKey']),
      publicKey: await this.importKey('jwk', { kty, crv, x, y }, curve, true, name === 'ECDSA' ? ['verify'] : []),
    };
  };
}
