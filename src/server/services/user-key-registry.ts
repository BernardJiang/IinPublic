/**
 * The keys of a user ID never change, and this is where the hub holds on to that. An ID computed from its keys proves
 * them (src/shared/user-key-id.ts) and needs no memory. For an older, random ID the first pair of keys the hub sees
 * stays, across restarts, and a record with other keys is refused. A phone's own node checks only what an ID proves.
 */
import fs from 'node:fs';
import path from 'node:path';
import { TECHSUPPORT_DM_TRUST_ANCHORS, TECHSUPPORT_ROOT_USER_ID } from '../../shared/techsupport';
import { userIdProvesKeys, type UserKeys } from '../../shared/user-key-id';

const MAX_ID = 256;
const MAX_KEY = 512;
/** Made-up IDs must not fill the disk; a hub that knows this many people takes no more on by itself. */
const MAX_USERS = 200_000;

export interface UserKeyRegistryOptions {
  /** Folder of the list; null keeps it in memory. Left out: next to the hub's other data, in memory for tests. */
  dir?: string | null;
  /** False on a phone's own node, which is not the one everybody asks. */
  remember?: boolean;
  /** TechSupport's record needs one of its known keys. Only a test hub has another TechSupport. */
  checkTechSupport?: boolean;
  maxUsers?: number;
}

const text = (value: unknown, max: number): string => (typeof value === 'string' && value.length <= max ? value.trim() : '');

function defaultDir(): string {
  return process.env.USER_KEYS_DIR || path.join(process.cwd(), `user-keys-${process.env.PORT || '8080'}`);
}

export class UserKeyRegistry {
  private readonly keys = new Map<string, UserKeys>();
  private readonly file: string | null = null;
  private readonly remember: boolean;
  private readonly checkTechSupport: boolean;
  private readonly maxUsers: number;

  constructor(options: UserKeyRegistryOptions = {}) {
    this.remember = options.remember !== false;
    this.checkTechSupport = options.checkTechSupport ?? process.env.NODE_ENV === 'production';
    this.maxUsers = options.maxUsers ?? MAX_USERS;
    const inMemory = !this.remember || process.env.E2E_GUN_MEMORY_ONLY === '1' || Boolean(process.env.JEST_WORKER_ID);
    const dir = options.dir === undefined ? (inMemory ? null : defaultDir()) : options.dir;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'user-keys.jsonl');
    let lines: string[] = [];
    try { lines = fs.readFileSync(this.file, 'utf8').split('\n'); } catch { /* none yet */ }
    for (const line of lines) {
      try {
        const { id, pub, epub } = JSON.parse(line) as Record<string, string>;
        if (id && pub && epub && !this.keys.has(id)) this.keys.set(id, { pub, epub });
      } catch { /* an empty line, or one cut short by a power loss */ }
    }
  }

  /** The keys that this ID is known to have. */
  of(userId: string): UserKeys | undefined {
    return this.keys.get(userId);
  }

  /** May a record give these keys to this ID? The first full pair of an older ID is kept from here on. */
  accepts(userId: string, given: { pub?: unknown; epub?: unknown }): boolean {
    if (given.pub == null && given.epub == null) return true;
    const id = text(userId, MAX_ID);
    const pub = text(given.pub, MAX_KEY);
    const epub = text(given.epub, MAX_KEY);
    if (!id || (given.pub != null && !pub) || (given.epub != null && !epub)) return false;
    const known = this.keys.get(id);
    if (known) return (!pub || pub === known.pub) && (!epub || epub === known.epub);
    if (id === TECHSUPPORT_ROOT_USER_ID && this.checkTechSupport) return TECHSUPPORT_DM_TRUST_ANCHORS.includes(pub);
    if (!pub || !epub) return userIdProvesKeys(id, { pub, epub }) === null;
    const proven = userIdProvesKeys(id, { pub, epub });
    if (proven === null && this.remember && this.keys.size < this.maxUsers) this.keep(id, { pub, epub });
    return proven !== false;
  }

  private keep(id: string, keys: UserKeys): void {
    this.keys.set(id, keys);
    if (this.file) fs.appendFileSync(this.file, `\n${JSON.stringify({ id, ...keys })}`, { mode: 0o600 });
  }

  resetForTesting(): void {
    this.keys.clear();
    if (this.file) fs.rmSync(this.file, { force: true });
  }
}
