/** @jest-environment node */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { freeEraseReserve, holdEraseReserve } from '../../node-app/erase-reserve';

// BUG-68 (2027-01-01): a full phone could not be erased. The whole way is in phone-path/53.
describe('the room held for an erase', () => {
  let dir = '';
  const file = () => path.join(dir, 'erase-reserve');
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iin-erase-reserve-')); });
  afterEach(() => { jest.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });
  const left = (bytes: number) => jest.spyOn(fs, 'statfsSync').mockReturnValue({ bavail: bytes / 4096, bsize: 4096 } as never);

  it('is a megabyte, made once, and gone when an erase asks for it', () => {
    left(1e9);
    holdEraseReserve(dir);
    expect(fs.statSync(file()).size).toBe(1024 * 1024);
    const write = jest.spyOn(fs, 'writeFileSync');
    holdEraseReserve(dir);
    expect(write).not.toHaveBeenCalled();
    freeEraseReserve(dir);
    freeEraseReserve(dir);
    expect(fs.existsSync(file())).toBe(false);
  });

  it('is not taken from a phone that is nearly full, and a half-written one does not stay', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    left(5e6);
    holdEraseReserve(dir);
    expect(fs.existsSync(file())).toBe(false);
    left(1e9);
    fs.writeFileSync(file(), 'half');
    jest.spyOn(fs, 'writeFileSync').mockImplementation(() => { throw new Error('ENOSPC'); });
    holdEraseReserve(dir);
    expect(fs.existsSync(file())).toBe(false);
  });
});
