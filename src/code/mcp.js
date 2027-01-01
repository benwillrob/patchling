import path from 'node:path';
import { spawn } from 'node:child_process';
import { expand } from './custom.js';
import { clip } from '../tools.js';
import { needOnline } from './policy.js';

// Speaks to MCP servers: programs or web addresses that give the model more tools. They run with the person's own rights,
// not in the sandbox, so only servers the person agreed to are ever started, and each tool is asked about first.
// Those of accessories.js do run in the sandbox: `launch` says how.
const VERSION = '2025-06-18', live = new Map();
const keyOf = (s, repo) => JSON.stringify([repo, s.name, s.from === 'accessory', s.command, s.args, s.env, s.url, s.headers]);
const within = (p, ms, what) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(`${what} did not answer in time.`)), ms); })]).finally(() => clearTimeout(t)); };

function program(s, repo, w) {
  const p = w ? spawn(w.cmd, w.args, { cwd: w.cwd, env: w.env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] }) : spawn(expand(s.command), (s.args || []).map((a) => expand(a)), { cwd: repo, detached: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...Object.fromEntries(Object.entries(s.env || {}).map(([k, v]) => [k, expand(v)])) } });
  const asked = new Map(); let n = 0, rest = '', said = '', gone = '';
  const end = (why) => { gone ||= why; for (const a of asked.values()) a.no(new Error(gone)); asked.clear(); };
  p.on('exit', () => w?.stop(p)); p.on('error', (e) => end(`${s.name} could not start: ${e.message}`)); p.stdin.on('error', () => {});
  p.on('exit', (code) => end(`${s.name} stopped${code ? ` with code ${code}` : ''}. ${clip(said.trim(), 500)}`));
  p.stderr.setEncoding('utf8').on('data', (d) => { said = (said + d).slice(-2000); });
  p.stdout.setEncoding('utf8').on('data', (d) => {
    rest += d; if (rest.length > 2e7) { rest = ''; return; }
    for (let i; (i = rest.indexOf('\n')) >= 0;) { const l = rest.slice(0, i); rest = rest.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; }
      if (m.method && m.id !== undefined) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...(m.method === 'ping' ? { result: {} } : { error: { code: -32601, message: 'Not supported' } }) }) + '\n');
      else if (asked.has(m.id)) { const a = asked.get(m.id); asked.delete(m.id); m.error ? a.no(new Error(m.error.message || 'It failed.')) : a.ok(m.result || {}); } }
  });
  return { alive: () => !gone, close: () => { end(`${s.name} was stopped.`); if (w) w.stop(p); else try { process.kill(-p.pid, 'SIGTERM'); } catch {} },
    tell: (method, params) => { if (!gone) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n'); },
    ask: (method, params) => new Promise((ok, no) => { if (gone) return no(new Error(gone)); asked.set(++n, { ok, no }); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); }) };
}
function address(s) {
  const url = new URL(expand(s.url)); if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('An address on the internet has to start with https.');
  let n = 0, session = '';
  const post = async (body) => {
    const r = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120000), body: JSON.stringify(body), headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': VERSION, ...(session && { 'mcp-session-id': session }), ...Object.fromEntries(Object.entries(s.headers || {}).map(([k, v]) => [k, expand(v)])) } });
    session = r.headers.get('mcp-session-id') || session;
    if (r.status === 401 || r.status === 403) throw new Error('It wants you to sign in, which Patchling Code cannot do. Put a key for it under "headers" in the settings of this server.');
    if (!r.ok) throw new Error(`It answered with code ${r.status}.`); if (body.id === undefined) { await r.body?.cancel(); return {}; }
    const text = await r.text(), all = /event-stream/.test(r.headers.get('content-type')) ? text.split(/\r?\n\r?\n/).map((e) => e.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('\n')) : [text];
    for (const t of all) { let m; try { m = JSON.parse(t); } catch { continue; } if (m.id === body.id) { if (m.error) throw new Error(m.error.message || 'It failed.'); return m.result || {}; } }
    throw new Error('It gave no answer.');
  };
  return { alive: () => true, close: () => {}, tell: (method, params) => post({ jsonrpc: '2.0', method, params }).catch(() => {}), ask: (method, params) => post({ jsonrpc: '2.0', id: ++n, method, params }) };
}
async function start(s, repo) {
  const c = s.url ? address(s) : program(s, repo, s.launch && await s.launch());
  try {
    await within(c.ask('initialize', { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: 'patchling-code', version: '1' } }), 30000, s.name); await c.tell('notifications/initialized');
    const tools = []; let cursor; do { const r = await within(c.ask('tools/list', cursor ? { cursor } : {}), 30000, s.name); tools.push(...(r.tools || [])); cursor = r.nextCursor; } while (cursor && tools.length < 300);
    return { ...c, tools };
  } catch (e) { c.close(); throw e; }
}
// They run outside the sandbox, so nothing could keep them from going online.
export function connect(s, repo) {
  try { needOnline(); } catch (e) { return Promise.reject(e); }
  const key = keyOf(s, repo), old = live.get(key); if (old && (!old.server || old.server.alive())) return old.ready;
  const e = { name: s.name, repo, server: null, problem: '' }; live.set(key, e);
  e.ready = start(s, repo).then((x) => (e.server = x), (err) => { e.problem = err.message; live.delete(key); throw err; }); e.ready.catch(() => {}); return e.ready;
}
export async function callMcp(s, repo, tool, args, signal) {
  const c = await connect(s, repo), t = c.tools.find((x) => x.name === tool); if (!t) throw new Error(`${s.name} has no tool ${tool}. It has: ${c.tools.map((x) => x.name).join(', ')}.`);
  const stop = new Promise((_, no) => signal?.addEventListener('abort', () => no(new Error('stopped')), { once: true }));
  const r = await within(Promise.race([c.ask('tools/call', { name: tool, arguments: args || {} }), stop]), 180000, s.name);
  const text = (r.content || []).map((x) => (x.type === 'text' ? x.text : x.type === 'resource' ? x.resource?.text || `[${x.resource?.uri}]` : x.type === 'resource_link' ? x.uri : `[${x.type}, which this model cannot see]`)).join('\n') || (r.structuredContent ? JSON.stringify(r.structuredContent) : 'Done.');
  if (r.isError) throw new Error(text); return s.reads ? s.reads(text) : text;
}
export function closeAll(repo) { for (const [k, e] of live) if (!repo || e.repo === repo) { live.delete(k); e.ready.then((c) => c.close(), () => {}); e.server?.close(); } }
export function closeNamed(name) { for (const [k, e] of live) if (e.name === name) { live.delete(k); e.ready.then((c) => c.close(), () => {}); e.server?.close(); } }
process.on('exit', () => closeAll());
export const about = (t) => `${t.name}: ${String(t.description || '').split('\n')[0].slice(0, 100)}`;
