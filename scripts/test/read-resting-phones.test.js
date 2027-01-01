const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '../read-resting-phones.mjs')).href);
const start = new Date(2026, 11, 30, 23, 0, 0).getTime();
const at = (minutes) => start + minutes * 60_000;

test('Android\'s time stamps', async () => {
  const { historyMs } = await load();
  assert.equal(historyMs('+1h02m03s004ms'), 3_723_004);
  assert.equal(historyMs('+250ms'), 250);
  assert.equal(historyMs('+1d1h'), 25 * 3_600_000);
});

test('how long a state was on counts only between the two times', async () => {
  const { readHistory } = await load();
  const history = [
    'Battery History (0% used):',
    '                    0 (14) RESET:TIME: 2026-12-30-23-00-00',
    '                    0 (1) 075 status=discharging +running +wake_lock wifi_radio=x +ble_scan phone_signal_strength=poor',
    '              +10m00s000ms (1) 074 -running',
    '              +20m00s000ms (1) 074 +running wake_reason=0:"alarm +gps "',
    '              +21m00s000ms (1) 073 -running -ble_scan',
    '              +50m00s000ms (1) 070 +running',
  ].join('\n');
  const { states, first, last } = readHistory(history, at(5), at(30));
  assert.deepEqual(states.running, { ms: 6 * 60_000, times: 1 });
  assert.deepEqual(states.ble_scan, { ms: 16 * 60_000, times: 0 });
  assert.equal(states.gps, undefined);
  assert.deepEqual([first, last], [74, 73]);
});

test('the charge counter gives mAh an hour, whichever way it counts, and deep sleep its share', async () => {
  const { readHistory } = await load();
  const history = (from, to) => ['                    0 (14) RESET:TIME: 2026-12-30-23-00-00', '   +5m00s000ms (1) 080 charge=9',
    `   +10m00s000ms (1) 079 charge=${from} device_idle=light`, '   +20m00s000ms (1) device_idle=full', `   +40m00s000ms (1) 078 charge=${to}`,
    '   +45m00s000ms (1) device_idle=off', '   +55m00s000ms (1) charge=1'].join('\n');
  for (const text of [history(100, 60), history(60, 100)]) {
    const { perHour, deep } = readHistory(text, at(10), at(50));
    assert.equal(Math.round(perHour), 80);
    assert.equal(deep, 25 * 60_000);
  }
  assert.equal(readHistory(history(1, 2), at(41), at(50)).perHour, undefined);
});

test('what the hub saw of one phone', async () => {
  const { readHub } = await load();
  const line = (minutes, kind, rest, ip = 'a') => ({ at: at(minutes), ip, kind, ...rest });
  const card = { what: 'POST /api/nearby/v3/card' };
  const seen = readHub([
    line(-1, 'request', card), line(2, 'request', card), line(2, 'bytes', { up: 100, down: 200 }), line(3, 'request', { what: 'GET /health' }),
    line(5, 'request', card, 'b'), line(18, 'request', card),
  ], 'a', at(0), at(20));
  assert.deepEqual(seen.requests, { 'POST /api/nearby/v3/card': 2, 'GET /health': 1 });
  assert.deepEqual([seen.up, seen.down, seen.busyMinutes], [100, 200, 3]);
  assert.equal(seen.silence, 15 * 60_000);
  // A card stands for six minutes: from minute 2 to 18 the hub had forgotten the phone for ten.
  assert.equal(seen.forgotten, 10 * 60_000);
});

test('the app\'s lines of Android\'s battery record', async () => {
  const { readCheckin } = await load();
  const record = ['9,0,i,uid,10758,com.iinpublic.app', '9,10758,l,cpu,900,100,0', '9,10758,l,wua,*walarm*:com.iinpublic.app.MAILBOX_POLL,42',
    '9,10758,l,wl,IinPublic:mailbox-poll,0,f,0,0,0,0,7000,p,42,0,9,7100,0,bp,0,0,0,0,0,w,0,0,0,0',
    '9,10758,l,nt,10,20,3000,4000,1,2,30,40,0,0,0', '9,10758,l,blem,31306145,65,0,31309084,0,491625,0,0,0,0,0', '9,10311,l,wua,other,5'].join('\n');
  assert.deepEqual(readCheckin(record, 10758), { network: { down: 3_010, up: 4_020, packets: 73 }, bleResults: 491_625, found: true, wakeups: 42, wakelockMs: 7_000, cpuMs: 1_000 });
  assert.equal(readCheckin(record, 10309).found, false);
});
