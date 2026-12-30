import { checkKey, useKey, forgetKey } from './second.js';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { settings, saveSettings, token, modelPath, maxMemoryGB } from './config.js';
import { stats, unload } from './model.js';
import * as github from './github.js';
import * as J from './jobs.js';
import { overview } from './compat.js';
import { PER_TOKEN, weightsGB, smallestGB, comfortableGB } from './memory.js';
import { measured } from './measured.js';
import * as library from './library.js';
import { bench, startBench, startHelperBench, cancelBench } from './bench.js';
import { helperApi } from './helperapi.js';
import { room } from './room.js';
import { arrived, download, startDownload, fetchModel, cancelDownload, checkToken } from './suggest.js';
import { browse, pick } from './shop.js';
import * as A from './account.js';
import { awake, setAwake } from './caffeine.js';

const PORT = +process.env.PATCHLING_PORT || 4317;
const same = (a) => { const x = Buffer.from(String(a || '')), y = Buffer.from(token); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const summary = ({ log, diff, tree, ...j }) => ({ ...j, last: log.findLast((l) => l.kind === 'tool')?.text });

const sizeAdvice = (f = comfortableGB) => Math.min(maxMemoryGB, f(weightsGB(modelPath()), measured(modelPath()).overheadGB));
const limitFrom = (v) => Math.min(maxMemoryGB, Math.max(4, Math.round((+v || 8) * 2) / 2));

// Helpers: a small model that guesses ahead for the one that fixes.
const busy = () => !!J.worker.current, helpers = helperApi({ free: () => { if (busy()) throw new Error('Wait for the current fix to finish, or stop it.'); if (bench.running) throw new Error('The benchmark is still running.'); }, test: (m) => { startHelperBench(m, { busy }); } });
arrived.tell = (dir, what) => { if (what?.after && !busy() && !bench.running) helpers.measure(what).catch(() => {}); };

const api = {
  ...helpers.api,
  'GET state': () => ({ model: { ...stats, name: settings.modelName || path.basename(modelPath().split('/snapshots/')[0]).replace(/^models--.*?--/, '') || 'none', id: modelPath() }, worker: J.worker, caffeine: awake(), bench, download, library: { local: library.localCount(), shared: library.info.shared, status: library.info.status }, maxMemoryGB, room: room(modelPath()) ? { baseGB: 0, perToken: 0, most: room(modelPath()) } : { baseGB: weightsGB(modelPath()) + (measured(modelPath()).overheadGB ?? 1), perToken: PER_TOKEN, most: settings.maxContext }, comfortGB: sizeAdvice(), leastGB: sizeAdvice(smallestGB), settings, jobs: [...J.jobs.values()].sort((a, b) => b.created - a.created).map(summary) }),
  'GET repos': () => github.listRepos(),
  'GET issues': (q) => { need(q.repo); return github.listIssues(q.repo); },
  'GET job': (q) => { const j = J.jobs.get(q.id); if (!j) throw new Error('Not found'); return j; },
  'GET models': () => overview({ usedGB: stats.memoryGB }),
  'POST benchmark': async () => {
    const fits = (await overview({ usedGB: stats.memoryGB })).models.filter((m) => ['good', 'slow'].includes(m.fit));
    startBench(fits, { busy: () => !!J.worker.current });
  },
  'POST cancel-benchmark': () => cancelBench(),
  'POST get-model': (_, b) => { startDownload(b.id, String(b.token || '')); }, // runs on; state reports progress
  'GET shop': (q) => browse(q.search, q.count),
  'POST get-from-shop': async (_, b) => { fetchModel(await pick(String(b.id), String(b.file)), String(b.token || '')); },
  'POST check-claude': (_, b) => checkKey(String(b.key || '')),
  'POST use-claude': (_, b) => { if (b.key) useKey(String(b.key)); else forgetKey(); },
  'POST check-token': (_, b) => checkToken(String(b.token || '')),
  'POST cancel-model': () => cancelDownload(),
  'POST use': async (_, b) => {
    const memoryCapGB = b.memoryCapGB === undefined ? settings.memoryCapGB : limitFrom(b.memoryCapGB);
    const m = (await overview({ limitGB: memoryCapGB })).models.find((x) => x.id === b.id);
    if (!m) throw new Error('That model is no longer installed.');
    if (!['good', 'slow'].includes(m.fit)) throw new Error(m.reason + '.');
    saveSettings({ model: m.id, modelName: m.name, memoryCapGB });
  },
  'GET account': () => A.account(),
  'GET login': () => A.loginStatus(),
  'POST login': () => A.startLogin(),
  'POST cancel-login': () => A.cancelLogin(),
  'POST fix': (_, b) => { need(b.repo); if (!Number.isInteger(b.number)) throw new Error('Bad issue number'); return { id: J.enqueue(b.repo, b.number, String(b.title || ''), { ...(b.anyway ? { anyway: true } : {}), ...(b.random ? { random: true } : {}), ...(b.online ? { online: true } : {}) }).id }; },
  'POST random': async (_, b) => { if (b.repo) need(b.repo); return { id: (await J.random({ repo: b.repo, where: b.where === 'public' ? 'public' : 'mine' })).id }; },
  'POST stop': (_, b) => J.stop(b.id),
  'POST discard': (_, b) => J.discard(b.id),
  'POST delete': (_, b) => J.remove(b.id),
  'POST clear-history': () => J.clearHistory(),
  'POST refresh-history': () => J.refreshHistory(),
  'POST publish': (_, b) => J.publish(b.id, b.title),
  'GET share': (q) => J.sharePreview(q.id),
  'POST share': (_, b) => J.share(b.id),
  'POST forget-library': () => library.forget(),
  'POST caffeine': (_, b) => setAwake(!!b.on),
  'POST pause': (_, b) => J.setPaused(!!b.paused),
  'POST settings': (_, b) => {
    const p = {};
    if (b.memoryCapGB !== undefined) p.memoryCapGB = limitFrom(b.memoryCapGB);
    if (['shared', 'local', 'off'].includes(b.library)) { p.library = b.library; library.info.status = ''; }
    if (b.autoPR !== undefined) p.autoPR = !!b.autoPR;
    if (b.autoRandom !== undefined) p.autoRandom = !!b.autoRandom;
    if (b.pluggedInOnly !== undefined) p.pluggedInOnly = !!b.pluggedInOnly;
    if (b.repo) { need(b.repo); const c = { ...settings.repos[b.repo] }; for (const k of ['setup', 'test']) if (k in b) { if (b[k] === null) delete c[k]; else c[k] = String(b[k]); } if ('watch' in b) c.watch = !!b.watch; p.repos = { ...settings.repos, [b.repo]: c }; }
    saveSettings(p); return settings;
  },
};
function need(r) { if (!github.validRepo(String(r || ''))) throw new Error('Bad repo name'); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(body); };
  // The Host check stops other websites reaching this server through DNS tricks.
  if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) return send(403, '{}');
  if (!url.pathname.startsWith('/api/')) return send(404, '{}');
  if (!same(req.headers['x-token'])) return send(401, '{"error":"Not signed in"}');
  try {
    let body = '';
    for await (const c of req) { body += c; if (body.length > 1e5) throw new Error('Too large'); }
    const h = api[`${req.method} ${url.pathname.slice(5)}`];
    if (!h) return send(404, '{"error":"Not found"}');
    send(200, JSON.stringify((await h(Object.fromEntries(url.searchParams), body ? JSON.parse(body) : {})) ?? {}));
  } catch (e) { send(400, JSON.stringify({ error: e.message, auth: e.auth })); }
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? 'Patchling is already running.' : e.message); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => { console.log(`Patchling: http://127.0.0.1:${PORT}/#${token}`); J.startWorkers(); });
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { unload(); process.exit(0); });
// The menu bar app holds this pipe open; if it dies, so do we, and the model with us.
if (process.env.PATCHLING_PARENT) process.stdin.resume().on('end', () => { unload(); process.exit(0); });
