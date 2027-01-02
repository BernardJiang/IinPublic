import { noteFailedWrite, onStorageFull } from '../../web/services/storage-full';

// BUG-67 (2027-01-01): on a full phone nothing said that what was written there could be lost.
describe('the notice that the device has no space left', () => {
  const at = (ms: number) => jest.spyOn(Date, 'now').mockReturnValue(ms);
  afterEach(() => jest.restoreAllMocks());

  it('comes for a full disk only, and once in ten minutes', () => {
    const told = jest.fn();
    onStorageFull(told);
    at(1_000_000);
    noteFailedWrite(new Error('storage did not answer for local/x'));
    expect(told).not.toHaveBeenCalled();
    noteFailedWrite(new Error("Error: ENOSPC: no space left on device, open 'radata-!-d6c.tmp'"));
    noteFailedWrite(new DOMException('full', 'QuotaExceededError'));
    expect(told).toHaveBeenCalledTimes(1);
    at(1_000_000 + 11 * 60_000);
    noteFailedWrite(new DOMException('full', 'QuotaExceededError'));
    expect(told).toHaveBeenCalledTimes(2);
  });

  it('comes at once again after the clock was set back', () => {
    const told = jest.fn();
    onStorageFull(told);
    at(50 * 60_000);
    noteFailedWrite('ENOSPC');
    at(0);
    noteFailedWrite('ENOSPC');
    expect(told).toHaveBeenCalledTimes(2);
  });
});
