import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { HOME, settings, saveSettings, modelPath, readJSON, writeJSON } from '../config.js';
import { exec } from '../exec.js';
import { wrap } from '../sandbox.js';
import { freeDisk, SPARE } from '../suggest.js';
import { budget } from './room.js';
import { leaving, needOnline, online } from './policy.js';
import { openDoor } from './door.js';

// Programs by others that a person can add on the Accessories page. None comes with the app, and none runs until it is started
// there. Each runs in the sandbox: it can change only its own folder, reads nothing else of the home folder, and reaches the
// internet only when the person switches that on. It thinks with the model of this app, through door.js.
//
// The version is fixed, and so is the day its parts may come from, so that a later, tampered part is never fetched.
export const CATALOG = [{
  id: 'openclaw', name: 'OpenClaw', by: 'the OpenClaw Foundation', page: 'https://openclaw.ai', licence: 'MIT',
  note: 'A personal assistant that does tasks by itself, such as writing files and running commands. You talk to it in your browser.',
  version: '2026.11.36', before: '2026-12-31T14:00:00Z', integrity: 'sha512-sq+z9Mid+822kc4vSN+sy4Zs/p8Zm9NlyUylSbHVdWUVF+lr7vCbg3tYp7mBTUtT2sGpOqyQXtDJ6aeYU+BgUw==',
  bytes: 9e8, least: 16384, main: 'openclaw.mjs', finish: ['--version'], args: ['gateway', 'run'], port: 18793, health: '/healthz',
  node: (v) => { const [a, b] = v.split('.').map(Number); return (a === 24 && b >= 16) || (a === 26 && b >= 1) || a > 26; }, nodeText: 'Node.js 24.16 or newer, or 26.1 or newer',
}];
const at = (x) => path.join(HOME, 'accessories', x.id), programOf = (x) => path.join(at(x), 'program'), dataOf = (x) => path.join(at(x), 'data'), packageOf = (dir, x) => path.join(dir, 'node_modules', x.id);
export const get = (id) => CATALOG.find((x) => x.id === id) || (() => { throw new Error('There is no such accessory.'); })();
const live = new Map(); // id: { state: 'downloading' | 'starting' | 'running' | 'stopping', problem, ... }
const now = (x) => live.get(x.id) || live.set(x.id, { state: '', problem: '' }).get(x.id);
const versionOf = (x) => readJSON(path.join(packageOf(programOf(x), x), 'package.json'), {})?.version || '';
const own = (x) => settings.accessories?.[x.id] || {};
const keep = (x, change) => saveSettings({ accessories: { ...settings.accessories, [x.id]: { ...own(x), ...change } } });
export const workspace = (x) => path.join(dataOf(x), 'workspace');

export const list = () => CATALOG.map((x) => {
  const l = now(x), have = versionOf(x), disk = have ? Infinity : freeDisk();
  return { id: x.id, name: x.name, by: x.by, note: x.note, page: x.page, licence: x.licence, sizeGB: x.bytes / 1e9, version: have, update: have && have !== x.version ? x.version : '', state: l.state || (have ? 'off' : 'none'), problem: l.problem, online: !!own(x).online, files: fs.existsSync(workspace(x)) ? workspace(x) : '', left: !have && fs.existsSync(dataOf(x)),
    blocked: disk < x.bytes + SPARE ? 'Not enough free disk space' : '' };
});
export const working = () => [...live.values()].some((l) => l.door?.busy());

// ---- Getting it. npm runs in the sandbox as well, and no part may run anything of its own while npm puts it in place.
// OpenClaw then tidies its own folder the first time it runs. It may not change that folder later, so it does so here, once it is
// known to be the expected one: still in the sandbox, and without the internet.

export function install(id) {
  const x = get(id), l = now(x); needOnline(); if (l.state) throw new Error(`${x.name} is busy. Stop it first.`);
  if (!x.node(process.versions.node)) throw new Error(`${x.name} needs ${x.nodeText}. This Mac has ${process.versions.node}. Update it with: brew upgrade node`);
  if (freeDisk() < x.bytes + SPARE) throw new Error('There is not enough free disk space.');
  l.stop = new AbortController(); Object.assign(l, { state: 'downloading', problem: '' });
  return (async () => {
    const part = path.join(at(x), 'part'), tmp = path.join(at(x), 'tmp'), { signal } = l.stop, clean = () => { for (const d of [part, tmp]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }); };
    try {
      clean(); fs.mkdirSync(part, { recursive: true, mode: 0o700 }); fs.mkdirSync(tmp, { recursive: true, mode: 0o700 }); writeJSON(path.join(part, 'package.json'), { name: 'accessory', private: true });
      const w = wrap(part, tmp, `npm install --ignore-scripts --no-audit --no-fund --save-exact --before=${x.before} ${x.id}@${x.version}`, { network: true }), r = await exec(w.cmd, w.args, { cwd: w.cwd, env: w.env, timeout: 30 * 60000, signal });
      if (signal.aborted) return; if (r.code) throw new Error(r.code === 127 || /npm: command not found/.test(r.out) ? 'npm was not found. It comes with Node.js: brew install node' : `The download failed: ${r.out.split('\n').filter((s) => /error|ERR!/i.test(s)).slice(0, 3).join(' ').slice(0, 300) || `npm ended with code ${r.code}`}`);
      if (readJSON(path.join(part, 'package-lock.json'), {}).packages?.[`node_modules/${x.id}`]?.integrity !== x.integrity || !fs.existsSync(path.join(packageOf(part, x), x.main))) throw new Error('The download is not what was expected, so it was thrown away.');
      if (x.finish) {
        const f = wrap(part, tmp, `exec "$NODE" "$MAIN" ${x.finish.map(quote).join(' ')}`, { extra: { NODE: process.execPath, MAIN: path.join(fs.realpathSync(packageOf(part, x)), x.main) } }), d = await exec(f.cmd, f.args, { cwd: f.cwd, env: f.env, timeout: 5 * 60000, signal });
        if (signal.aborted) return; if (d.code) throw new Error(`${x.name} could not be set up: ${d.out.trim().split('\n').at(-1).slice(0, 300) || `it ended with code ${d.code}`}`);
      }
      fs.rmSync(programOf(x), { recursive: true, force: true, maxRetries: 3 }); fs.renameSync(part, programOf(x));
    } catch (e) { if (!signal.aborted) l.problem = e.message; } finally { clean(); l.state = ''; l.stop = null; }
  })();
}
// Its program goes. What it made and remembers stays, unless the person wants that gone too.
export async function remove(id, files) {
  const x = get(id), l = now(x); if (l.state === 'downloading') throw new Error('Cancel the download first.'); await stop(id); l.problem = '';
  fs.rmSync(files ? at(x) : programOf(x), { recursive: true, force: true, maxRetries: 3 });
}

// ---- Running it

const freePort = (want) => new Promise((ok, no) => { const s = net.createServer().on('error', () => (want ? freePort(0).then(ok, no) : no(new Error('No port is free.')))).listen(want, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
// What it has to be set to here, each time. Everything else a person changed in its own settings stays. As it comes, it tells the
// model about 20,000 tokens before the first question, too much for a small one. So it starts with fewer tools and no extra skills.
export function configure(x, { port, door, tokens }) {
  const file = path.join(dataOf(x), 'openclaw.json'); let c = {};
  if (fs.existsSync(file)) { c = readJSON(file, null); if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error(`The settings of ${x.name} cannot be read: ${file}`); }
  const d = (c.agents ??= {}).defaults ??= {};
  c.gateway = { ...c.gateway, mode: 'local', bind: 'loopback', port, auth: { mode: 'token', token: '${PATCHLING_ACCESSORY_TOKEN}' } };
  c.models = { mode: 'replace', ...c.models, providers: { ...c.models?.providers, patchling: { baseUrl: `http://127.0.0.1:${door}/v1`, apiKey: '${PATCHLING_MODEL_KEY}', api: 'openai-completions', timeoutSeconds: 3600, models: [{ id: 'local', name: 'Patchling Code', reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: tokens, maxTokens: 4096 }] } } };
  d.model ??= { primary: 'patchling/local' }; d.experimental ??= { localModelLean: true }; d.skipBootstrap ??= true; c.skills ??= { allowBundled: ['none'] }; c.tools ??= { deny: ['github_publish', 'github_read', 'github_search', 'agents_wait', 'subagents', 'sessions_yield', 'dispatch_action', 'openclaw'] }; d.workspace = workspace(x);
  c.discovery = { ...c.discovery, mdns: { mode: 'off' } }; c.update = { ...c.update, checkOnStart: false }; writeJSON(file, c); return file;
}
// Everything it started, also what left its group.
function family(pid) {
  let rows; try { rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((s) => s.trim().split(/\s+/).map(Number)); } catch { return [pid]; }
  const all = [pid]; for (let i = 0; i < all.length; i++) for (const [p, parent] of rows) if (parent === all[i] && !all.includes(p)) all.push(p); return all;
}
const kill = (p) => { const all = family(p.pid); try { process.kill(-p.pid, 'SIGKILL'); } catch {} for (const pid of all) try { process.kill(pid, 'SIGKILL'); } catch {} };
// It ends with this app, even when the app is killed: then the pipe closes, and the one who reads it ends the group.
const HOLD = 'exec 3<&0; (read -r x <&3; kill -9 0) & exec "$NODE" "$MAIN" "$@" </dev/null 3<&-';
const quote = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;

export function start(id) {
  const x = get(id), l = now(x); if (l.state) throw new Error(`${x.name} is already on, or busy.`); if (!versionOf(x)) throw new Error(`Download ${x.name} first.`);
  if (!x.node(process.versions.node)) throw new Error(`${x.name} needs ${x.nodeText}. Update it with: brew upgrade node`);
  const model = modelPath(); if (!model) throw new Error('No model is chosen. Pick one in Models.'); const tokens = budget(model);
  if (tokens < x.least) throw new Error(`${x.name} needs a model with room for ${x.least} tokens, and yours has ${tokens} now. Raise the memory limit in Settings, or pick a smaller model in Models.`);
  return begin(x, l, tokens); // what is wrong before this point is said at once, and the rest shows on the page
}
async function begin(x, l, tokens) {
  const run = crypto.randomUUID(); Object.assign(l, { state: 'starting', problem: '', run }); const ended = () => l.run !== run;
  try {
    for (const d of [dataOf(x), workspace(x)]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    const door = await openDoor(); if (ended()) { door.close(); return; } l.door = door; const port = await freePort(x.port); if (ended()) return; const token = crypto.randomBytes(24).toString('hex'), net_ = !!own(x).online && online();
    const config = fs.realpathSync(path.dirname(configure(x, { port, door: door.port, tokens }))), main = path.join(fs.realpathSync(packageOf(programOf(x), x)), x.main);
    // Its program is the folder it may not change, and its data the one it may. It starts in its data, because the shell of macOS
    // writes the text of a here-document (<<) to a file in the current folder, and OpenClaw uses those.
    // Its parts talk over a socket, whose path may have 103 letters at most. Its data is too deep for that, so each run gets a
    // short folder of its own, which goes when it stops.
    const nook = l.nook = fs.mkdtempSync(path.join(fs.realpathSync('/tmp'), 'patchling-'));
    const w = wrap(programOf(x), dataOf(x), `set -- ${x.args.map(quote).join(' ')}; ${HOLD}`, { write: false, network: net_, local: { serve: port, reach: [port, door.port], nook }, extra: {
      TMPDIR: nook + '/', NODE: process.execPath, MAIN: main, CI: undefined, OPENCLAW_HOME: path.join(config, 'home'), OPENCLAW_STATE_DIR: config, OPENCLAW_CONFIG_PATH: path.join(config, 'openclaw.json'), PATCHLING_ACCESSORY_TOKEN: token, PATCHLING_MODEL_KEY: door.key,
      OPENCLAW_NO_AUTO_UPDATE: '1', OPENCLAW_DISABLE_BONJOUR: '1', DO_NOT_TRACK: '1', CLAWHUB_DISABLE_TELEMETRY: '1', ...(!net_ && { OPENCLAW_OFFLINE: '1' }) } });
    const log = fs.openSync(path.join(at(x), 'log.txt'), 'w', 0o600), p = spawn(w.cmd, w.args, { cwd: config, env: w.env, detached: true, stdio: ['pipe', log, log] }); fs.closeSync(log); p.stdin.on('error', () => {});
    Object.assign(l, { proc: p, port, token, online: net_ });
    const gone = (why) => { if (ended()) return; kill(p); close(l); l.problem = `${x.name} stopped${why ? `: ${why}` : '.'}`; };
    p.on('error', (e) => gone(e.message)); p.on('exit', () => gone(lastWords(x)));
    for (let i = 0; i < 360; i++) {
      if (ended()) return; if (await fetch(`http://127.0.0.1:${port}${x.health}`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false)) { if (!ended()) l.state = 'running'; return; }
      await new Promise((r) => setTimeout(r, 500));
    }
    gone('it took too long to start');
  } catch (e) { if (!ended()) { if (l.proc) kill(l.proc); close(l); l.problem = e.message; } throw e; }
}
const tidy = (l) => { if (l.nook) try { fs.rmSync(l.nook, { recursive: true, force: true, maxRetries: 3 }); } catch {} l.nook = ''; };
function close(l) { l.door?.close(); tidy(l); Object.assign(l, { state: '', run: '', proc: null, door: null, port: 0, token: '', online: false }); }
const lastWords = (x) => { try { return fs.readFileSync(path.join(at(x), 'log.txt'), 'utf8').replace(/\x1b\[[0-9;]*m/g, '').trim().split('\n').reverse().find((s) => /error|cannot|invalid|failed|refus/i.test(s))?.slice(0, 300) || ''; } catch { return ''; } };
export async function stop(id) {
  const x = get(id), l = now(x); if (l.state === 'downloading') return void l.stop?.abort(); const p = l.proc; if (!l.state) return; l.run = ''; l.state = 'stopping'; l.door?.close();
  if (p && p.exitCode === null && p.signalCode === null) { // a moment to write down what it is doing
    const done = new Promise((r) => p.once('exit', r)), all = family(p.pid); for (const pid of all) try { process.kill(pid, 'SIGTERM'); } catch {} await Promise.race([done, new Promise((r) => setTimeout(r, 5000))]); kill(p); for (const pid of all) try { process.kill(pid, 'SIGKILL'); } catch {}
  }
  close(l);
}
// The address of its page, with the key in the part a browser does not send on.
export function address(id) { const x = get(id), l = now(x); if (l.state !== 'running') throw new Error(`Start ${x.name} first.`); return `http://127.0.0.1:${l.port}/#token=${l.token}`; }
export async function setOnline(id, on) { const x = get(id); if (on) needOnline(); keep(x, { online: !!on }); if (['starting', 'running'].includes(now(x).state)) { await stop(id); try { await start(id); } catch (e) { now(x).problem = e.message; } } }

// Once the internet is blocked, one that could use it ends, and so does a download.
leaving.add(() => { for (const x of CATALOG) { const l = now(x); if (l.online || l.state === 'downloading') { l.problem = 'Stopped, because internet access was blocked.'; stop(x.id).catch(() => {}); } } });
process.on('exit', () => { for (const l of live.values()) { l.stop?.abort(); if (l.proc) kill(l.proc); tidy(l); } });
