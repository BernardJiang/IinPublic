#!/usr/bin/env node
/**
 * What two phones did at rest, off the cable: `node scripts/read-resting-phones.mjs <folder of native-app/63>`.
 * Only the time off the cable counts. Prints one Markdown table, so that two runs can be laid side by side in docs/testing/.
 */
import fs from 'node:fs';
import path from 'node:path';

const HOUR = 3_600_000;
const HUB_FORGETS_MS = 6 * 60_000;

/** Android's `+1h2m3s4ms` as milliseconds. */
export function historyMs(text) {
  let ms = 0;
  for (const [, value, unit] of text.matchAll(/(\d+)(ms|d|h|m|s)/g)) ms += Number(value) * { d: 24 * HOUR, h: HOUR, m: 60_000, s: 1_000, ms: 1 }[unit];
  return ms;
}

/** How long each state was on between two times, and how often it began. `history` = `dumpsys batterystats --history`. */
export function readHistory(history, from, to) {
  let base; const on = new Map(); const out = {}; const levels = []; const charges = []; const idle = [];
  const add = (name, start, end) => {
    const [a, b] = [Math.max(start, from), Math.min(end, to)];
    if (b <= a) return;
    out[name] ??= { ms: 0, times: 0 };
    out[name].ms += b - a;
    if (start >= from) out[name].times += 1;
  };
  let at;
  for (const line of history.split('\n')) {
    const row = /^\s+(0|\+\S+) \(\d+\) (.*)$/.exec(line);
    if (!row) continue;
    const time = /(?:RESET:)?TIME: (\d+)-(\d+)-(\d+)-(\d+)-(\d+)-(\d+)/.exec(row[2]);
    const since = row[1] === '0' ? 0 : historyMs(row[1]);
    if (time) { const [, y, mo, d, h, mi, s] = time.map(Number); base = new Date(y, mo - 1, d, h, mi, s).getTime() - since; }
    if (base === undefined) continue;
    at = base + since;
    const level = /^(\d{1,3})(?: |$)/.exec(row[2]);
    if (level) levels.push([at, Number(level[1])]);
    const charge = /(?:^| )charge=(\d+)/.exec(row[2]);
    if (charge) charges.push([at, Number(charge[1])]);
    const mode = /(?:^| )device_idle=([a-z]+)/.exec(row[2]);
    if (mode) idle.push([at, mode[1]]);
    for (const [, sign, name] of row[2].replace(/"[^"]*"/g, '""').matchAll(/(?:^| )([+-])([a-z_]+)(?==|\s|$)/g)) {
      if (sign === '+') { if (!on.has(name)) on.set(name, at); }
      else if (on.has(name)) { add(name, on.get(name), at); on.delete(name); }
    }
  }
  for (const [name, start] of on) add(name, start, Math.min(to, at ?? to));
  const during = levels.filter(([time]) => time >= from && time <= to).map(([, level]) => level);
  // In mAh, about every ten minutes: finer than whole percents. One phone counts down, another up.
  const counted = charges.filter(([time]) => time >= from && time <= to);
  const [one, other] = [counted[0], counted.at(-1)];
  const perHour = one && other[0] > one[0] ? Math.abs(other[1] - one[1]) / ((other[0] - one[0]) / HOUR) : undefined;
  const deep = idle.reduce((sum, [time, mode], index) => sum + (mode === 'full'
    ? Math.max(0, Math.min(idle[index + 1]?.[0] ?? to, to) - Math.max(time, from)) : 0), 0);
  return { states: out, first: during[0], last: during.at(-1), perHour, deep };
}

/** What the hub's recorder saw of one phone: requests by kind, the longest silence, how long the hub had forgotten it. */
export function readHub(lines, ip, from, to) {
  const mine = lines.filter((line) => line.ip === ip && line.at >= from && line.at <= to);
  const requests = {}; let [up, down] = [0, 0]; const minutes = new Set(); let [last, silence] = [from, 0];
  for (const line of mine) {
    if (line.kind === 'request') requests[line.what] = (requests[line.what] ?? 0) + 1;
    if (line.kind === 'bytes') { up += line.up; down += line.down; }
    minutes.add(Math.floor(line.at / 60_000));
    silence = Math.max(silence, line.at - last); last = line.at;
  }
  silence = Math.max(silence, to - last);
  const cards = [from, ...mine.filter((line) => line.kind === 'request' && line.what === 'POST /api/nearby/v3/card').map((line) => line.at), to];
  const forgotten = cards.slice(1).reduce((sum, time, index) => sum + Math.max(0, time - cards[index] - HUB_FORGETS_MS), 0);
  return { requests, up, down, busyMinutes: minutes.size, silence, forgotten };
}

/** The app's own lines in `dumpsys batterystats -c`: how often its alarms woke the phone, and how long it kept it awake. */
export function readCheckin(checkin, uid) {
  const rows = checkin.split('\n').map((line) => line.trim().split(',')).filter((cols) => cols[1] === String(uid) && cols[2] === 'l');
  const sum = (kind, column) => rows.filter((cols) => cols[3] === kind).reduce((total, cols) => total + (Number(cols[column]) || 0), 0);
  // cpu: time in the app's own code, time in the system for it. wl: name, full, f, count, …, partial time (column 11).
  // blem: total time, count, …, results (column 9): everything the search handed over, also what the app then throws away.
  // nt: bytes on mobile data in and out, on Wi-Fi in and out (4 to 7), the same in packets (8 to 11). With what goes from phone to phone.
  const network = { down: sum('nt', 4) + sum('nt', 6), up: sum('nt', 5) + sum('nt', 7), packets: [8, 9, 10, 11].reduce((total, column) => total + sum('nt', column), 0) };
  return { network, bleResults: sum('blem', 9), found: rows.length > 0, wakeups: sum('wua', 5), wakelockMs: sum('wl', 11), cpuMs: sum('cpu', 4) + sum('cpu', 5) };
}

/** With the app and without it, when the phones stopped it themselves on the way (E2E_REST_STOP_APP_MIN). */
function withAndWithout(folder, start, end) {
  const parts = [];
  for (const serial of Object.values(start.ips)) {
    const read = (name) => fs.readFileSync(path.join(folder, serial.slice(0, 4), name), 'utf8');
    const { from, to } = end.away[serial] ?? {}; const stopped = Number(read('stopped.txt').trim()) * 1_000;
    if (!from || !to || !stopped) { console.error(`${serial.slice(0, 4)}: the app was not stopped on the way`); continue; }
    // A phone needs about half an hour to settle; after the app is gone, a few minutes.
    for (const [what, a, b] of [['with the app', Math.min(from + 30 * 60_000, stopped), stopped], ['without', Math.min(stopped + 5 * 60_000, to), to]]) {
      const { states, perHour, deep } = readHistory(read('history.txt'), a, b); const hours = (b - a) / HOUR;
      const share = (name) => `${Math.round((states[name]?.ms ?? 0) / (b - a) * 100)} %`;
      parts.push([`${serial.slice(0, 4)}, ${what}`, `${Math.round(hours * 60)} min`, perHour === undefined ? '?' : `${perHour.toFixed(0)} mAh`, share('running'),
        ((states.running?.times ?? 0) / hours).toFixed(0), share('wifi_radio'), share('mobile_radio'), share('wifi_scan'), share('ble_scan'), `${Math.round(deep / (b - a) * 100)} %`]);
    }
  }
  const rows = ['', 'Measured', 'Battery an hour', 'Processor awake', 'Woken an hour', 'Wi-Fi radio', 'Mobile radio', 'Wi-Fi scan', 'Bluetooth scan', 'Deep sleep'];
  rows.forEach((name, row) => { console.log(`| ${name} | ${parts.map((part) => part[row]).join(' | ')} |`); if (!row) console.log(`|---|${parts.map(() => '---|').join('')}`); });
}

function main(folder) {
  const json = (name) => JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'));
  const [start, end] = [json('start.json'), json('end.json')];
  if (Object.values(start.ips).some((serial) => fs.existsSync(path.join(folder, serial.slice(0, 4), 'stopped.txt')))) return withAndWithout(folder, start, end);
  const lines = fs.readFileSync(path.join(folder, 'hub.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const rows = new Map(); const names = [];
  const put = (row, value) => { rows.set(row, [...(rows.get(row) ?? Array(names.length - 1).fill('–')), value]); };
  const minutes = (ms) => `${(ms / 60_000).toFixed(1)} min`;
  for (const [ip, serial] of Object.entries(start.ips)) {
    const { from, to } = end.away[serial] ?? {};
    if (!from || !to) { console.error(`${serial.slice(0, 4)}: never off the cable`); continue; }
    names.push(serial.slice(0, 4));
    const hours = (to - from) / HOUR;
    const read = (name) => { try { return fs.readFileSync(path.join(folder, serial.slice(0, 4), name), 'utf8'); } catch { return ''; } };
    const history = readHistory(read('history.txt'), from, to);
    const hub = readHub(lines, ip, from, to);
    const share = (name) => { const each = history.states[name]; return each ? `${minutes(each.ms)} (${Math.round(each.ms / (to - from) * 100)} %), begun ${each.times}×` : 'none'; };
    put('Off the cable', `${hours.toFixed(2)} h`);
    put('App', read('pid.txt').trim() === start.pids[serial] ? 'ran through' : 'stopped or started anew');
    put('Battery', `${history.first ?? '?'} → ${history.last ?? '?'} %`);
    put('Processor awake', share('running'));
    put('Wi-Fi radio', share('wifi_radio')); put('Mobile radio', share('mobile_radio'));
    put('Wi-Fi scan', share('wifi_scan')); put('Bluetooth scan', share('ble_scan')); put('GPS', share('gps'));
    const uid = start.uids?.[serial] ?? new RegExp(',uid,(\\d+),com\\.iinpublic\\.app').exec(read('checkin.txt'))?.[1];
    const app = readCheckin(read('checkin.txt'), uid);
    put('Woken by the app’s alarms', app.found ? `${app.wakeups} (${(app.wakeups / hours).toFixed(1)} an hour)` : 'not in the record');
    // Android's alarm list, since the app was set up shortly before the start: also where the battery record has no line for it.
    const alarms = new RegExp(`u0a${uid - 10_000}:com\\.iinpublic\\.app [^\\n]*?(\\d+) wakeups`).exec(read('alarms.txt'));
    put('The same, by the alarm list', alarms ? `${alarms[1]} (${(alarms[1] / ((to - start.readyAt) / HOUR)).toFixed(1)} an hour)` : '–');
    put('Kept awake by the app', app.found ? minutes(app.wakelockMs) : 'not in the record');
    put('Processor time of the app', app.found ? minutes(app.cpuMs) : 'not in the record');
    put('Bluetooth results Android handed to the app', app.found ? `${app.bleResults} (${(app.bleResults / hours / 60).toFixed(0)} a minute)` : 'not in the record');
    const estimate = new RegExp(`Uid u0a${uid - 10_000}: ([\\d.]+)`).exec(read('stats.txt'));
    put('The app, Android’s estimate', estimate ? `${estimate[1]} mAh` : 'not in the record');
    const [was, is] = [start.before[serial]?.native, end.after?.[serial]?.native];
    for (const [key, name] of [['bleScan', 'Bluetooth scan'], ['bleAdvertise', 'Bluetooth announcing'], ['nsd', 'Search in the Wi-Fi'], ['wifiDirectDiscovery', 'Wi-Fi Direct search']]) {
      // The counters begin with the process: after a new start they only tell about the time since.
      const each = is?.[key]; const through = read('pid.txt').trim() === start.pids[serial];
      const [ms, starts, results, foreign] = ['activeMs', 'starts', 'results', 'foreign'].map((field) => (each?.[field] ?? 0) - (through ? was?.[key]?.[field] ?? 0 : 0));
      put(`${name}, the app’s count`, each ? `${minutes(ms)}, begun ${starts}×${each.results === undefined ? '' : `, ${results} found`}${each.foreign === undefined ? '' : `, ${foreign} from other devices`}` : '–');
    }
    // Its record may begin a little before the cable came out; the hub's part is exact.
    put('All the app’s traffic, phone to phone included', app.found
      ? `${Math.round(app.network.up / 1024)} KB up, ${Math.round(app.network.down / 1024)} KB down, ${(app.network.packets / hours / 60).toFixed(0)} packets a minute` : 'not in the record');
    put('To and from the hub', `${Math.round(hub.up / 1024)} KB up, ${Math.round(hub.down / 1024)} KB down`);
    put('Minutes with traffic', `${hub.busyMinutes} of ${Math.round(hours * 60)}`);
    put('Longest silence', minutes(hub.silence));
    put('Not listed at the hub', minutes(hub.forgotten));
    for (const [what, count] of Object.entries(hub.requests).sort((a, b) => b[1] - a[1])) put(`\`${what}\``, `${count} (${(count / hours).toFixed(1)} an hour)`);
    for (const [row, values] of rows) if (values.length < names.length) rows.set(row, [...values, '–']);
  }
  console.log(`| | ${names.join(' | ')} |\n|---|${names.map(() => '---|').join('')}`);
  for (const [row, values] of rows) console.log(`| ${row} | ${values.join(' | ')} |`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) main(process.argv[2]);
