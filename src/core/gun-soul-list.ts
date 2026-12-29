/**
 * The names of all records under a prefix: in Gun's memory and in its storage (Radisk, where the names
 * are sorted). Gun itself has no such list, and records that nothing links to have no other.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Between a record's name and its field in Radisk (`gun/lib/store.js`). */
const FIELD = String.fromCharCode(27);

/** `rad`: this Gun's Radisk (`Radisk.has[file]`), with `Radix.map`; without one only memory is looked at. */
export async function listSouls(gun: any, prefix: string, rad?: any, Radix?: { map(tree: unknown, each: (value: unknown, key: string) => void): void }): Promise<string[]> {
  const souls = new Set<string>();
  for (const soul of Object.keys(gun?._?.graph ?? {})) if (soul.startsWith(prefix)) souls.add(soul);
  if (rad && Radix) {
    await new Promise<void>((resolve, reject) => {
      // One answer per file that holds some of them; `more` on all but the last.
      rad(prefix, (error: unknown, tree: unknown, info?: { more?: number }) => {
        if (error) { reject(new Error(`storage could not list ${prefix}: ${String(error)}`)); return; }
        if (tree && typeof tree === 'object') Radix.map(tree, (_value, key) => { souls.add((prefix + key).split(FIELD)[0]!); });
        if (!info?.more) resolve();
      }, {});
    });
  }
  return [...souls];
}
