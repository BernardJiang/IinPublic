/** A new link takes the other person's key from the link or the hub, whichever has it first (BUG-2). */
import { firstEpub } from '../../peer-host/peer-host';

const after = <T>(ms: number, value: T): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), ms));

describe('firstEpub', () => {
  it('does not ask the hub when the link has the key', async () => {
    const fromHub = jest.fn(async () => 'hub');
    expect(await firstEpub(() => 'link', fromHub)).toBe('link');
    expect(fromHub).not.toHaveBeenCalled();
  });

  it('takes the key from the greeting that arrives while the hub is still asked', async () => {
    let greeted: string | undefined;
    setTimeout(() => { greeted = 'link'; }, 120);
    const startedAt = Date.now();
    expect(await firstEpub(() => greeted, () => after(2_000, 'hub'))).toBe('link');
    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });

  it('takes the hub\'s answer when no greeting names a key', async () => {
    expect(await firstEpub(() => undefined, () => after(80, 'hub'))).toBe('hub');
  });

  it('gives nothing when the hub fails or does not know them, so the link tries again later', async () => {
    expect(await firstEpub(() => undefined, async () => { throw new Error('offline'); })).toBe('');
    expect(await firstEpub(() => undefined, async () => '')).toBe('');
  });
});
