import dns from 'node:dns/promises';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { guard } from '../sandbox.js';
import { isPrivate } from './web.js';

// The browser's way to the internet. Its sandbox has none, so everything it asks for comes through here, where each address
// is checked: nothing on this Mac or the home network, no site a rule forbids, and nothing at all once the internet is blocked.
export async function resolve(host) {
  const found = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await dns.lookup(host, { all: true }).catch(() => { throw new Error(`${host} was not found. Is this Mac online?`); });
  if (!found.length || found.some((x) => isPrivate(x.address))) throw new Error('That address is on this Mac or your own network, which it may not open.'); return found[0].address;
}
export const names = { resolve }; // the tests have sites of their own
const ways = new Set();
export const closeWays = () => { for (const w of [...ways]) w.close(); };

// Servers on this Mac, such as the one of a page being built, can only be reached while a page of the project is open (`local`).
// A website must not get at them.
const HERE = /^(?:localhost|127\.0\.0\.1|\[?::1\]?)$/i;
// Hosts Chrome talks to by itself. They stay shut until a page asks for one (`asked`).
const CHROMES = /^(?:(?:www|accounts|update|clients\d*)\.google\.com|(?:content-autofill|optimizationguide-pa|safebrowsing|update)\.googleapis\.com)$/i;
// `may` says whether a site is allowed. Other programs on this Mac must not get out this way, so it takes a password.
export async function openWay(may = () => true) {
  const user = 'patchling', pass = crypto.randomBytes(18).toString('hex'), want = Buffer.from(`Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`), open = new Set(), here = new Set(), w = { asked: new Set() };
  const own = (q) => { const got = Buffer.from(String(q.headers['proxy-authorization'] || '')); return got.length === want.length && crypto.timingSafeEqual(got, want); };
  const to = async (host) => { host = host.replace(/^\[|\]$/g, ''); if (HERE.test(host)) { if (w.local) return host; throw new Error('not allowed'); } if (CHROMES.test(host) && !w.asked.has(host.toLowerCase())) throw new Error('not allowed'); if (!guard.online() || !may(host)) throw new Error('not allowed'); const ip = await names.resolve(host); if (!guard.online()) throw new Error('not allowed'); return ip; };
  const keep = (s) => { open.add(s); s.on('close', () => open.delete(s)); s.on('error', () => {}); return s; };
  const server = http.createServer(async (q, r) => {
    if (!own(q)) { r.writeHead(407, { 'proxy-authenticate': 'Basic realm="patchling"', 'content-length': 0 }); return r.end(); }
    try {
      const u = new URL(q.url); if (u.protocol !== 'http:') throw new Error('not allowed'); const ip = await to(u.hostname), headers = { ...q.headers }; for (const h of ['proxy-authorization', 'proxy-connection']) delete headers[h];
      const out = http.request({ host: ip, port: u.port || 80, method: q.method, path: u.pathname + u.search, headers, agent: false }, (a) => { r.writeHead(a.statusCode, a.headers); a.pipe(r); a.on('error', () => r.destroy()); });
      out.on('socket', keep); out.on('error', () => { r.headersSent ? r.destroy() : r.writeHead(502).end(); }); r.on('close', () => out.destroy()); q.pipe(out);
    } catch { r.headersSent ? r.destroy() : r.writeHead(403).end(); }
  });
  server.on('connection', keep);
  server.on('connect', async (q, s, head) => {
    keep(s); if (!own(q)) return s.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="patchling"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    try {
      const m = q.url.match(/^(.*):(\d+)$/), ip = await to(m[1]), out = keep(net.connect(+m[2], ip)); if (HERE.test(m[1])) { here.add(s); s.on('close', () => here.delete(s)); } let up = false;
      out.on('connect', () => { up = true; s.write('HTTP/1.1 200 OK\r\n\r\n'); if (head.length) out.write(head); out.pipe(s); s.pipe(out); }); out.on('close', () => { if (!up && s.writable) s.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n'); else s.destroy(); }); s.on('close', () => out.destroy());
    } catch { s.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'); }
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); }); server.unref();
  Object.assign(w, { port: server.address().port, user, pass, local: false, leave() { w.local = false; for (const s of here) s.destroy(); }, close() { ways.delete(w); server.close(); for (const s of open) s.destroy(); } }); ways.add(w); return w;
}
