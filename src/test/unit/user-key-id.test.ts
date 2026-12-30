import { v4 as uuidv4 } from 'uuid';
import { isKeyedUserId, userIdForKeys, userIdProvesKeys } from '../../shared/user-key-id';

describe('a user ID computed from its keys', () => {
  const keys = { pub: 'pub-a.b', epub: 'epub-a.b' };

  it('is the same every time, looks like a UUID and proves exactly its two keys', () => {
    const id = userIdForKeys(keys);
    expect(id).toBe(userIdForKeys({ ...keys }));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(isKeyedUserId(id)).toBe(true);
    expect(userIdProvesKeys(id, keys)).toBe(true);
    expect(userIdProvesKeys(id, { ...keys, epub: 'other' })).toBe(false);
    expect(userIdProvesKeys(id, { ...keys, pub: 'other' })).toBe(false);
    expect(userIdProvesKeys(id, { pub: keys.epub, epub: keys.pub })).toBe(false);
  });

  it('says nothing about an older, random ID', () => {
    for (let i = 0; i < 200; i += 1) expect(isKeyedUserId(uuidv4())).toBe(false);
    expect(userIdProvesKeys(uuidv4(), keys)).toBeNull();
    expect(userIdProvesKeys('techsupport-root', keys)).toBeNull();
  });

  it('has the right shape for any keys', () => {
    for (let i = 0; i < 200; i += 1) expect(isKeyedUserId(userIdForKeys({ pub: `p${i}`, epub: `e${i}` }))).toBe(true);
  });
});
