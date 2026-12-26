import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  deriveBackendApiBaseFromLocation,
  deriveGunHubUrlFromLocation,
} from '../../web/services/web-gun-service';
import {
  EMBEDDED_NODE_DEFAULT_HUB,
  resolveEmbeddedNodeConfig,
} from '../../shared/embedded-node-config';
import { resolveUpstreamHubPeers, buildAllowedOrigin } from '../../server/bootstrap/http-bootstrap';
import { quarantineTransientSignalRadata, scrubTransientSignalRadata, stripTransientSignalKeys } from '../../node-app/embedded-node';

const repoRoot = path.resolve(__dirname, '..', '..', '..');

const generatedDirs = new Set([
  'assets',
  'build',
  'dist',
  'node_modules',
]);

function walkFiles(dir: string, extensions: Set<string>, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (generatedDirs.has(entry.name)) continue;
      walkFiles(full, extensions, out);
    } else if (extensions.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

describe('production/development topology contract', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalAllowedOrigins = process.env.IINPUBLIC_ALLOWED_ORIGINS;
  const originalE2EMemoryOnly = process.env.E2E_GUN_MEMORY_ONLY;
  const originalTlsDisable = process.env.TLS_DISABLE;
  const originalEmbeddedNode = process.env.IINPUBLIC_EMBEDDED_NODE;
  const originalLoopbackOnly = process.env.IINPUBLIC_LOOPBACK_ONLY;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalAllowedOrigins === undefined) delete process.env.IINPUBLIC_ALLOWED_ORIGINS;
    else process.env.IINPUBLIC_ALLOWED_ORIGINS = originalAllowedOrigins;
    if (originalE2EMemoryOnly === undefined) delete process.env.E2E_GUN_MEMORY_ONLY;
    else process.env.E2E_GUN_MEMORY_ONLY = originalE2EMemoryOnly;
    if (originalTlsDisable === undefined) delete process.env.TLS_DISABLE;
    else process.env.TLS_DISABLE = originalTlsDisable;
    if (originalEmbeddedNode === undefined) delete process.env.IINPUBLIC_EMBEDDED_NODE;
    else process.env.IINPUBLIC_EMBEDDED_NODE = originalEmbeddedNode;
    if (originalLoopbackOnly === undefined) delete process.env.IINPUBLIC_LOOPBACK_ONLY;
    else process.env.IINPUBLIC_LOOPBACK_ONLY = originalLoopbackOnly;
  });

  it('keeps browser URL derivation compatible across production, LAN dev, and native loopback', () => {
    expect(deriveBackendApiBaseFromLocation('https:', 'www.iinpublic.com', '')).toBe('https://www.iinpublic.com');
    expect(deriveGunHubUrlFromLocation('https:', 'www.iinpublic.com', '')).toBe('https://www.iinpublic.com/gun');

    expect(deriveBackendApiBaseFromLocation('http:', '192.168.10.48', '3001')).toBe('http://192.168.10.48:8080');
    expect(deriveGunHubUrlFromLocation('http:', 'devbox.local', '3003')).toBe('http://devbox.local:8082/gun');

    expect(deriveBackendApiBaseFromLocation('http:', '127.0.0.1', '8088')).toBe('http://127.0.0.1:8088');
    expect(deriveGunHubUrlFromLocation('http:', '127.0.0.1', '8088')).toBe('http://127.0.0.1:8088/gun');
  });

  it('keeps native embedded nodes configured for the production hub without generic Gun peering', () => {
    const embedded = resolveEmbeddedNodeConfig({ IINPUBLIC_EMBEDDED_NODE: '1' });

    expect(embedded.hubGunPeers).toEqual([EMBEDDED_NODE_DEFAULT_HUB]);
    expect(embedded.upstreamHubBaseUrl).toBe('https://www.iinpublic.com');
    expect(embedded.hubRelayMode).toBe('explicit-http');
    expect(embedded.loopbackOnly).toBe(true);
    expect(resolveUpstreamHubPeers(embedded, { e2eMemoryOnly: false, devGunFresh: false })).toEqual([]);
  });

  it('gives Android embedded Node enough bounded heap for established native graphs', () => {
    const nativeShim = fs.readFileSync(
      path.join(repoRoot, 'android/app/src/main/cpp/native-lib.cpp'),
      'utf8',
    );

    expect(nativeShim).toContain('const_cast<char*>("--max-old-space-size=768")');

    const nodeBridge = fs.readFileSync(
      path.join(repoRoot, 'android/app/src/main/java/com/iinpublic/app/NodeBridge.kt'),
      'utf8',
    );
    expect(nodeBridge).toContain('lastUpdateTime');
  });

  it('bounds Android Node diagnostics and isolates Node from disk-write failures', () => {
    const nativeShim = fs.readFileSync(
      path.join(repoRoot, 'android/app/src/main/cpp/native-lib.cpp'),
      'utf8',
    );

    expect(nativeShim).toContain('NODE_STDIO_LOG_MAX_BYTES = 4 * 1024 * 1024');
    expect(nativeShim).toContain('/node-stdio.log.1');
    expect(nativeShim).toContain('redirect_node_stdio_to_bounded_log(sandbox_dir)');
    expect(nativeShim).toContain('if (log_fd < 0) continue; // Always drain the pipe');
    expect(nativeShim).not.toContain('dup2(log_fd, STDOUT_FILENO)');
  });

  it('quarantines only transient signaling chunks before embedded Gun starts', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-radata-quarantine-'));
    const radataDir = path.join(dataDir, 'radata');
    fs.mkdirSync(radataDir);
    const transient = [
      'p2p-signal%2Fchannel%2Fnonce%1Bsignature',
      'undefinedp2p-signal%2Flegacy%1BpayloadHash',
    ];
    const durable = ['users%2Falice%1BstageName', 'talks%2Ftalk-1%1Btitle', '!'];
    for (const file of [...transient, ...durable]) {
      fs.writeFileSync(path.join(radataDir, file), file);
    }

    try {
      const result = quarantineTransientSignalRadata(dataDir, 1234);
      expect(result.movedFiles).toBe(2);
      expect(result.quarantineDir).toContain('radata-transient-quarantine');
      expect(fs.readdirSync(radataDir).sort()).toEqual(durable.sort());
      expect(fs.readdirSync(result.quarantineDir!).sort()).toEqual(transient.sort());
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('strips signaling keys from a mixed Radisk chunk and leaves other souls intact', () => {
    const esc = String.fromCharCode(27);
    const leaf = (v: unknown) => ({ '': { ':': v, '>': 1 } });
    const chunk = {
      p: {
        '2p-signal': { [`${esc}pairkey`]: leaf({ '#': 'p2p-signal/pairkey' }), '/pairkey/n1': { [`${esc}frame`]: leaf('SDP') } },
        airConversations: { [`/c1${esc}x`]: leaf('keep-me') },
      },
      u: { ndefinedp2p: { '-signal/legacy/n9': { [`${esc}frame`]: leaf('LEGACY-SDP') } }, sers2: leaf('keep-u') },
      users: { [`/alice${esc}stageName`]: leaf('Alice') },
    };
    const stripped = JSON.parse(stripTransientSignalKeys(JSON.stringify(chunk))!);
    expect(JSON.stringify(stripped)).not.toContain('SDP');
    expect(stripped.u).toEqual({ sers2: leaf('keep-u') });
    expect(JSON.stringify(stripped)).not.toContain('2p-signal');
    expect(stripped.p.airConversations).toEqual(chunk.p.airConversations);
    expect(stripped.users).toEqual(chunk.users);
    expect(stripTransientSignalKeys(JSON.stringify({ users: chunk.users }))).toBeNull();
    expect(stripTransientSignalKeys('not json')).toBeNull();
  });

  it('scrubs stale Radisk temp files and signaling keys at boot, keeping originals', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-scrub-'));
    const radataDir = path.join(dataDir, 'radata');
    fs.mkdirSync(radataDir);
    const esc = String.fromCharCode(27);
    fs.writeFileSync(path.join(dataDir, 'radata-p2p-signal%2Fx-abc.tmp'), 'partial');
    fs.writeFileSync(path.join(dataDir, 'radata-!-g1o.tmp'), 'partial');
    fs.writeFileSync(path.join(dataDir, 'main.js'), 'keep');
    fs.writeFileSync(path.join(radataDir, 'mixed'), JSON.stringify({ p: { '2p-signal': { [`${esc}k`]: { '': { ':': 1, '>': 1 } } } }, users: { a: { '': { ':': 'Alice', '>': 1 } } } }));
    fs.writeFileSync(path.join(radataDir, 'clean'), JSON.stringify({ users: { b: { '': { ':': 'Bob', '>': 1 } } } }));
    try {
      const result = scrubTransientSignalRadata(dataDir, 99);
      expect(result.movedFiles).toBe(3);
      expect(fs.readdirSync(dataDir).filter((name) => name.endsWith('.tmp'))).toEqual([]);
      expect(fs.existsSync(path.join(dataDir, 'main.js'))).toBe(true);
      const mixed = fs.readFileSync(path.join(radataDir, 'mixed'), 'utf8');
      expect(mixed).not.toContain('2p-signal');
      expect(mixed).toContain('Alice');
      expect(fs.readdirSync(result.quarantineDir!).sort()).toEqual(['mixed', 'radata-!-g1o.tmp', 'radata-p2p-signal%2Fx-abc.tmp']);
      expect(fs.readFileSync(path.join(radataDir, 'clean'), 'utf8')).toContain('Bob');
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('restricts production CORS while allowing non-production LAN development origins', () => {
    process.env.NODE_ENV = 'production';
    expect(buildAllowedOrigin()).toEqual([
      /^https:\/\/(?:www\.)?iinpublic\.com$/,
      'https://iinpublic-network.onrender.com',
    ]);

    // This assertion is specifically about the HTTPS-required (non-plaintext-test) branch of
    // `buildAllowedOrigin()`, so it must control both env vars that select the plaintext branch
    // itself rather than assume they're unset ambiently — `npm run test:all` runs this suite
    // with `E2E_GUN_MEMORY_ONLY=1` already exported for the E2E phases, which otherwise flips
    // this to the http:// regex and fails the https:// assertions below.
    delete process.env.E2E_GUN_MEMORY_ONLY;
    delete process.env.TLS_DISABLE;
    process.env.NODE_ENV = 'test';
    const devOrigin = buildAllowedOrigin();
    expect(devOrigin).toBeInstanceOf(RegExp);
    expect((devOrigin as RegExp).test('https://localhost:3001')).toBe(true);
    expect((devOrigin as RegExp).test('https://192.168.10.48:3001')).toBe(true);
    expect((devOrigin as RegExp).test('https://iinpublic-lan.localhost:3001')).toBe(true);
    expect((devOrigin as RegExp).test('http://localhost:3001')).toBe(false);
  });

  it('allows HTTP origins only in explicitly isolated test mode', () => {
    process.env.NODE_ENV = 'test';
    process.env.E2E_GUN_MEMORY_ONLY = '1';
    const testOrigin = buildAllowedOrigin();

    expect((testOrigin as RegExp).test('http://localhost:3001')).toBe(true);
    expect((testOrigin as RegExp).test('https://localhost:3001')).toBe(false);
  });

  it('limits a production embedded app node to loopback HTTP origins', () => {
    process.env.NODE_ENV = 'production';
    process.env.IINPUBLIC_EMBEDDED_NODE = '1';
    process.env.IINPUBLIC_LOOPBACK_ONLY = '1';
    const appOrigin = buildAllowedOrigin();

    expect((appOrigin as RegExp).test('http://127.0.0.1:8088')).toBe(true);
    expect((appOrigin as RegExp).test('http://localhost:8088')).toBe(true);
    expect((appOrigin as RegExp).test('http://192.168.10.50:8088')).toBe(false);
    expect((appOrigin as RegExp).test('https://127.0.0.1:8088')).toBe(false);
  });

  it('allows an operator to replace the production origin allowlist', () => {
    process.env.NODE_ENV = 'production';
    process.env.IINPUBLIC_ALLOWED_ORIGINS =
      'https://preview.example, https://another.example';

    expect(buildAllowedOrigin()).toEqual([
      'https://preview.example',
      'https://another.example',
    ]);
  });

  it('keeps hard-coded loopback URLs limited to explicit native/dev-local paths', () => {
    const allowedFiles = new Set([
      // OPEN-38: the foreground service polls its own on-device node's mailbox.
      'android/app/src/main/java/com/iinpublic/app/BackgroundAgentCoordinator.kt',
      // BUG-8: the backup file is read from and given to the phone's own node.
      'android/app/src/main/java/com/iinpublic/app/DeviceBackup.kt',
      'android/app/src/main/java/com/iinpublic/app/MailboxWatcher.kt',
      'android/app/src/main/java/com/iinpublic/app/NodeRadioLink.kt',
      'android/app/src/main/java/com/iinpublic/app/MainActivity.kt',
      'android/app/src/main/java/com/iinpublic/app/NearbyConnectivityManager.kt',
      'android/app/src/main/java/com/iinpublic/app/NodeBridge.kt',
      'android/app/src/main/java/com/iinpublic/app/NodeForegroundService.kt',
      // Test fixture proving debug-only overrides accept loopback while release builds reject it.
      'android/app/src/test/java/com/iinpublic/app/AndroidLaunchNetworkPolicyTest.kt',
      'platforms/desktop/main.js',
      'platforms/ios/IinPublic/ViewController.swift',
      'src/node-app/embedded-node.ts',
      'src/shared/config.ts',
      'src/shared/embedded-node-config.ts',
      'src/shared/p2p-runtime.ts',
      'src/web/app/app.ts',
      'src/web/index.ts',
      'src/web/services/direct-p2p-conversation-transport.ts',
      'src/web/services/gun-bridge.ts',
      'src/web/services/loopback-probe.ts',
      'src/web/services/p2p-local-node-bridge-client.ts',
      'src/web/services/web-chatroom-service.ts',
      'src/web/services/web-gun-service.ts',
    ]);
    const roots = ['android', 'platforms/desktop', 'platforms/ios', 'src/node-app', 'src/shared', 'src/web'];
    const extensions = new Set(['.ts', '.js', '.kt', '.swift']);
    const loopbackPattern = /(https?:\/\/(?:localhost|127\.0\.0\.1)|ws:\/\/127\.0\.0\.1|localhost:\d+)/;
    const offenders: string[] = [];

    for (const root of roots) {
      for (const file of walkFiles(path.join(repoRoot, root), extensions)) {
        const rel = path.relative(repoRoot, file);
        if (!loopbackPattern.test(fs.readFileSync(file, 'utf8'))) continue;
        if (!allowedFiles.has(rel)) offenders.push(rel);
      }
    }

    expect(offenders).toEqual([]);
  });
});
