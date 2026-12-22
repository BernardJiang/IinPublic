import net from 'node:net';

/** Check the dual-stack bind a local Playwright server needs, without disturbing its owner. */
export async function androidSweepPortAvailable(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return false;
  const listen = (host, ipv6 = false) => new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (error) => {
      resolve(ipv6 && ['EAFNOSUPPORT', 'EADDRNOTAVAIL'].includes(error.code));
    });
    server.listen({ port, host, ...(ipv6 ? { ipv6Only: true } : {}) }, () => server.close(() => resolve(true)));
  });
  // macOS can allow a wildcard bind beside an already-bound loopback address. Check both
  // exact loopback and wildcard addresses on each stack.
  return await listen('127.0.0.1') && await listen('0.0.0.0')
    && await listen('::1', true) && await listen('::', true);
}

export async function freeAndroidLanePorts(candidates, probe = androidSweepPortAvailable) {
  const available = await Promise.all(candidates.map(async (gunPort) => {
    const webPort = gunPort - 8080 + 3001;
    const [gun, web] = await Promise.all([probe(gunPort), probe(webPort)]);
    return gun && web ? gunPort : null;
  }));
  return available.filter((port) => port !== null);
}
