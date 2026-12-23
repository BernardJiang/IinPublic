/**
 * Test servers opened on "any free port" listen on 127.0.0.1 only. Supertest opens them on all
 * addresses and then calls 127.0.0.1; macOS may hand out a port that another program already holds on
 * 127.0.0.1 (an adb tunnel, a browser), and that program then gets the request: a 404, an empty
 * answer or "socket hang up" from a route that works (2026-12-17, 2026-12-22).
 */
const net = require('net');

if (!net.Server.prototype.listen.onLoopback) {
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (port, ...rest) {
    const done = rest.pop();
    const anyAddress = port === 0 && rest.length === 0 && (done === undefined || typeof done === 'function');
    if (!anyAddress) return listen.apply(this, arguments);
    if (done) this.once('listening', done);
    // Not listen({ host }): that looks the name up first, and supertest reads the port at once.
    this._listen2('127.0.0.1', 0, 4, 511);
    return this;
  };
  net.Server.prototype.listen.onLoopback = true;
}
