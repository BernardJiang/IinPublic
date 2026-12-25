const assert = require('node:assert/strict');
const test = require('node:test');

test('Wi-Fi Direct selects eligible phones in sweep order without requiring the Honor FCP', async () => {
  const { offlineWifiDirectPhones } = await import('../lib/android-offline-wifi-direct.mjs');
  const capabilities = {
    p30: { sdk: '29', features: 'feature:android.hardware.wifi.direct\r\n' },
    c10: { sdk: '34', features: 'feature:android.hardware.wifi.direct\n' },
    frd: { sdk: '24', features: 'feature:android.hardware.wifi.direct\n' },
    noWifiDirect: { sdk: '35', features: 'feature:android.hardware.wifi\n' },
    ph1: { sdk: '29', features: 'feature:android.hardware.wifi.direct\n' },
    m10: { sdk: '36', features: 'feature:android.hardware.wifi.direct\n' },
  };
  const devices = Object.keys(capabilities).map((serial) => ({ serial }));
  const eligible = await offlineWifiDirectPhones(devices, async (command, args) => {
    assert.equal(command, 'adb');
    const [, serial, , query] = args;
    const capability = capabilities[serial];
    return { stdout: query === 'getprop' ? capability.sdk : capability.features };
  });

  assert.deepEqual(eligible.map(({ serial }) => serial), ['p30', 'c10', 'ph1', 'm10']);
});

test('Wi-Fi Direct excludes devices whose capabilities cannot be read', async () => {
  const { offlineWifiDirectPhones } = await import('../lib/android-offline-wifi-direct.mjs');
  const devices = ['disconnected', 'unknownSdk', 'unreadableFeatures'].map((serial) => ({ serial }));
  const eligible = await offlineWifiDirectPhones(devices, async (_command, args) => {
    const [, serial, , query] = args;
    if (serial === 'unknownSdk') return { stdout: 'unavailable\n' };
    if (serial === 'unreadableFeatures' && query === 'getprop') return { stdout: '29\n' };
    throw new Error('ADB query failed');
  });

  assert.deepEqual(eligible, []);
});

test('SDK and Wi-Fi Direct capabilities share one probe per phone without losing legacy authors', async () => {
  const { androidPhoneCapabilities } = await import('../lib/android-offline-wifi-direct.mjs');
  const devices = ['legacy', 'modern', 'unreadableWifi', 'unknown'].map((serial) => ({ serial }));
  const sdkBySerial = { legacy: '24', modern: '34', unreadableWifi: '29', unknown: '' };
  const queries = [];
  const capabilities = await androidPhoneCapabilities(devices, async (_command, args) => {
    const [, serial, , query] = args;
    queries.push([serial, query]);
    if (query === 'getprop') return { stdout: sdkBySerial[serial] };
    if (serial === 'unreadableWifi') throw new Error('feature query failed');
    return { stdout: 'feature:android.hardware.wifi.direct\n' };
  });
  assert.deepEqual(capabilities.map(({ sdk, wifiDirect }) => ({ sdk, wifiDirect })), [
    { sdk: 24, wifiDirect: false }, { sdk: 34, wifiDirect: true },
    { sdk: 29, wifiDirect: false }, { sdk: null, wifiDirect: false },
  ]);
  assert.equal(queries.filter(([, query]) => query === 'getprop').length, devices.length);
  assert.deepEqual(capabilities.filter(({ sdk }) => sdk !== null && sdk <= 30).map(({ device }) => device.serial), ['legacy', 'unreadableWifi']);
});

test('a phone that shows the app in a test version of WebView is known', async () => {
  const { androidPhoneCapabilities } = await import('../lib/android-offline-wifi-direct.mjs');
  const webViews = {
    m10: 'Current WebView package (name, version): (com.google.android.webview.dev, 162.0.8222.0)',
    c10: 'Current WebView package (name, version): (com.google.android.webview, 159.0.8154.107)\n  Valid package com.google.android.webview.dev (versionName: 162.0.8222.0)',
  };
  const phones = await androidPhoneCapabilities(Object.keys(webViews).map((serial) => ({ serial })), async (_command, args) => {
    const [, serial, , ...query] = args;
    if (query[0] === 'getprop') return { stdout: '34' };
    return { stdout: query[1] === 'webviewupdate' ? `Current WebView Update Service state\n  ${webViews[serial]}\n` : 'feature:android.hardware.wifi.direct\n' };
  });
  assert.deepEqual(phones.map(({ device, wifiDirect, testWebView }) => [device.serial, wifiDirect, testWebView]), [['m10', true, true], ['c10', true, false]]);
});

test('mixed-release pairing leaves a capable offline trio idle when possible', async () => {
  const { mixedReleasePair } = await import('../lib/android-offline-wifi-direct.mjs');
  assert.deepEqual(mixedReleasePair(['p30', 'c10', 'ph1', 'frd', 'm10'], ['p30', 'c10', 'ph1', 'm10']), ['frd', 'm10']);
  assert.deepEqual(mixedReleasePair(['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'c', 'd', 'e']), ['d', 'e']);
  assert.deepEqual(mixedReleasePair(['p30', 'c10', 'ph1', 'frd'], ['p30', 'c10', 'ph1']), ['p30', 'c10']);
});

test('stale Wi-Fi Direct cleanup leaves an idle radio alone', async () => {
  const { clearStaleWifiDirectGroup } = await import('../lib/android-offline-wifi-direct.mjs');
  const calls = [];
  const changed = await clearStaleWifiDirectGroup('phone', async (_command, args) => {
    calls.push(args.slice(3));
    return { stdout: 'groupFormed: false' };
  });
  assert.equal(changed, false);
  assert.deepEqual(calls, [['dumpsys', 'wifip2p']]);
});

test('stale Wi-Fi Direct cleanup waits for the group to close and restores the LAN', async () => {
  const { clearStaleWifiDirectGroup } = await import('../lib/android-offline-wifi-direct.mjs');
  const calls = [];
  let enabled = true;
  assert.equal(await clearStaleWifiDirectGroup('phone', async (_command, args) => {
    const command = args.slice(3).join(' ');
    calls.push(command);
    if (command === 'svc wifi disable') enabled = false;
    if (command === 'svc wifi enable') enabled = true;
    return { stdout: command === 'dumpsys wifip2p' ? `groupFormed: ${enabled}` : 'inet 192.0.2.1/24' };
  }), true);
  assert.deepEqual(calls, ['dumpsys wifip2p', 'input keyevent KEYCODE_WAKEUP', 'svc wifi disable', 'dumpsys wifip2p', 'svc wifi enable', 'ip -4 addr show wlan0']);
});

test('LAN preflight leaves a connected phone alone', async () => {
  const { ensureAndroidWifiLan } = await import('../lib/android-offline-wifi-direct.mjs');
  const calls = [];
  assert.equal(await ensureAndroidWifiLan('phone', async (_command, args) => {
    calls.push(args.slice(3).join(' '));
    return { stdout: 'inet 192.0.2.1/24' };
  }), false);
  assert.deepEqual(calls, ['ip -4 addr show wlan0']);
});

test('LAN preflight recovers Wi-Fi disabled by an interrupted cellular test', async () => {
  const { ensureAndroidWifiLan } = await import('../lib/android-offline-wifi-direct.mjs');
  const calls = [];
  let enabled = false;
  assert.equal(await ensureAndroidWifiLan('phone', async (_command, args) => {
    const command = args.slice(3).join(' ');
    calls.push(command);
    if (command === 'svc wifi enable') enabled = true;
    return { stdout: command === 'settings get global wifi_on' ? '0' : enabled ? 'inet 192.0.2.1/24' : '' };
  }), true);
  assert.deepEqual(calls, ['ip -4 addr show wlan0', 'input keyevent KEYCODE_WAKEUP', 'settings get global wifi_on', 'svc wifi enable', 'ip -4 addr show wlan0']);
});

test('LAN preflight restarts an enabled but disconnected radio once', async () => {
  const { ensureAndroidWifiLan } = await import('../lib/android-offline-wifi-direct.mjs');
  const calls = [];
  let recovered = false;
  assert.equal(await ensureAndroidWifiLan('phone', async (_command, args) => {
    const command = args.slice(3).join(' ');
    calls.push(command);
    if (command === 'svc wifi enable') recovered = true;
    return { stdout: command === 'settings get global wifi_on' ? '1' : recovered ? 'inet 192.0.2.1/24' : '' };
  }), true);
  assert.deepEqual(calls, ['ip -4 addr show wlan0', 'input keyevent KEYCODE_WAKEUP', 'settings get global wifi_on', 'svc wifi disable', 'svc wifi enable', 'ip -4 addr show wlan0']);
});
