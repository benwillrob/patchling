import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { settings, saveSettings, token, modelPath, maxMemoryGB } from '../config.js';
import { stats, unload } from '../model.js';
import { overview } from '../compat.js';
import { freeGB, weightsGB, smallestGB, comfortableGB, PER_TOKEN } from '../memory.js';
import { measured } from '../measured.js';
import { arrived, download, startDownload, fetchModel, cancelDownload } from '../suggest.js';
import { helperApi } from '../helperapi.js';
import { browse, pick } from '../shop.js';
import { awake, setAwake } from '../caffeine.js';
import * as C from './chat.js';
import { room } from './room.js';
import { isRemote, join, leave, pickRemote, roomOf } from '../remote.js';
import { block, needOnline, state as internet } from './policy.js';
import { MODES } from './rules.js';
import { listFiles } from './project.js';
import { asText, list as commandList } from './commands.js';
import { stopTask } from './tasks.js';
import { CUSTOM } from './custom.js';
import { may, there } from './hands.js';
import { getEyes, pickEyes, vision } from './eyes.js';
import { result } from '../bench.js';
import { keyOf, startTrials, stopTrials, trials } from './trials.js';
import { stopSetup } from '../setup.js';
import * as P from './gitpanel.js';
import { diffOf, show } from './git.js';
import { logout, repos } from './hub.js';
import * as A from './accessories.js';

const PORT = +process.env.PATCHLING_CODE_PORT || 4318;
const same = (a) => { const x = Buffer.from(String(a || '')), y = Buffer.from(token); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const limitFrom = (v) => Math.min(maxMemoryGB, Math.max(4, Math.round((+v || 8) * 2) / 2));
const advice = (f) => Math.min(maxMemoryGB, f(weightsGB(modelPath()), measured(modelPath()).overheadGB));
const nameNow = () => settings.modelName || path.basename(modelPath().split('/snapshots/')[0]).replace(/^models--.*?--/, '') || 'none';

// Asks Patchling itself to pause, when its fix is what a chat is waiting for.
async function pausePatchling() {
  const t = fs.readFileSync(path.join(os.homedir(), '.patchling/token'), 'utf8').trim();
  const r = await fetch('http://127.0.0.1:4317/api/pause', { method: 'POST', headers: { 'x-token': t }, body: JSON.stringify({ paused: true }), signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (!r?.ok) throw new Error('Patchling did not answer. Pause it in its own window.');
}
const at = (gb) => room(modelPath(), gb);
// A model that was just downloaded is tried out right away when nothing else needs the memory. Otherwise that happens before its first chat.
const free = () => { if (trials.running) throw new Error('Your models are being tested. Stop that first.'); if ([...C.chats.values()].some((c) => c.live.busy)) throw new Error('A chat is still working. Stop it first.'); if (A.working()) throw new Error('An accessory is still using the model. Stop it first.'); };
const helpers = helperApi({ need: needOnline, free, test: (m) => startTrials('helper', [m]) });
const open = (f) => { if (!(settings.folders || []).includes(f)) throw new Error('That folder is not open in Patchling Code.'); return f; };
const idle = () => !trials.running && !A.working() && ![...C.chats.values()].some((c) => c.live.busy);
arrived.tell = async (dir, what) => {
  try {
    if (what?.after) return void (idle() && await helpers.measure(what)); // a helper, which is measured right away
    if (!idle()) return; const m = (await overview({ usedGB: stats.memoryGB })).models.find((x) => (x.id === dir || x.id.startsWith(dir + path.sep)) && ['good', 'slow'].includes(x.fit));
    if (m && idle() && freeGB() + stats.memoryGB >= m.needsGB) await C.setUpNow(m.id);
  } catch {} // it is tried again before its first chat
};
const api = {
  'GET state': () => ({
    model: { state: stats.state, memoryGB: stats.memoryGB, peakGB: stats.peakGB, gpu: stats.gpu, cpu: stats.cpu, otherGPU: stats.otherGPU, onGPU: stats.onGPU, name: nameNow(), id: modelPath(), speed: stats.tokensPerSecond, waitingFor: stats.waitingFor || '' },
    server: settings.server ? { url: settings.server.url, name: settings.server.name, context: settings.server.context, sees: !!settings.server.sees, inUse: isRemote(modelPath()) } : null, internet: internet(),
    accessories: A.list(), caffeine: awake(), download, trials, maxMemoryGB, comfortGB: advice(comfortableGB), leastGB: advice(smallestGB),
    room: isRemote(modelPath()) ? { baseGB: 0, perToken: 0, most: roomOf() } : at(maxMemoryGB) ? { baseGB: 0, perToken: 0, most: at(settings.memoryCapGB) } : { baseGB: weightsGB(modelPath()) + (measured(modelPath()).overheadGB ?? 1), perToken: PER_TOKEN, most: settings.maxContext },
    settings: { memoryCapGB: settings.memoryCapGB, mode: settings.mode || 'auto', think: settings.think !== false, idleSeconds: settings.idleSeconds, style: settings.style || 'normal', custom: CUSTOM, computer: !!settings.computer, apps: settings.apps || [] },
    folders: (settings.folders || []).map((f) => ({ path: f, name: path.basename(f), there: fs.existsSync(f), allowed: settings.allowed?.[f] || [] })),
    chats: [...C.chats.values()].sort((a, b) => b.updated - a.updated).map(C.summary),
  }),
  'GET watch': (q) => C.watch(q.id, +q.after || 0),
  'GET files': async (q) => { const c = C.chats.get(q.id); if (!c) throw new Error('That chat no longer exists.'); const want = String(q.like || '').toLowerCase(); return (await listFiles(c.folder)).filter((f) => f.toLowerCase().includes(want)).sort((a, b) => path.basename(b).toLowerCase().startsWith(want) - path.basename(a).toLowerCase().startsWith(want) || a.length - b.length).slice(0, 8); },
  // Git and GitHub, for the panel beside the chat.
  'GET git': (q) => P.overview(open(q.folder)),
  'GET git-change': (q) => diffOf(open(q.folder), String(q.file || '')),
  'GET git-commit': async (q) => ({ text: await show(open(q.folder), String(q.id || '')) }),
  'GET git-pull': (q) => P.pull(open(q.folder)),
  'POST git': (_, b) => P.act(b),
  'POST git-link': (_, b) => P.link(b),
  'POST new-project': (_, b) => P.begin(b),
  'GET github': (q) => P.hub(q),
  'GET github-repos': () => repos(),
  'POST github-login': (_, b) => P.login(String(b.host || '')),
  'POST github-cancel': () => P.cancelLogin(),
  'POST github-logout': () => logout(),
  'POST clone': (_, b) => { P.clone(b); }, // runs on; GET github tells how it goes
  'POST stop-clone': () => P.stopClone(),
  'POST chat': (_, b) => ({ id: C.create(b.folder, b.mode).id }),
  'POST send': (_, b) => C.send(b.id, b.text, b.pictures),
  'POST answer': (_, b) => C.answer(b.id, b.asked, ['yes', 'always'].includes(b.allow) ? b.allow : 'no', b.text),
  'GET commands': (q) => commandList(C.need(q.id)),
  'GET text': (q) => ({ text: asText(C.need(q.id)) }),
  'POST rewind': (_, b) => C.rewind(b.id, +b.at, ['chat', 'files'].includes(b.what) ? b.what : 'both'),
  'POST fork': (_, b) => ({ id: C.fork(b.id, b.at === undefined ? undefined : +b.at).id }),
  'POST rename': (_, b) => C.rename(b.id, b.title),
  'POST stop-task': (_, b) => { stopTask(b.id, String(b.task)); C.touch(C.need(b.id).items.at(-1) || {}); },
  'POST stop': (_, b) => C.stop(b.id),
  'POST undo': (_, b) => C.undo(b.id),
  'POST mode': (_, b) => C.setMode(b.id, b.mode),
  'POST delete': (_, b) => C.remove(b.id),
  'POST forget-folder': (_, b) => C.forgetFolder(String(b.folder || '')),
  'POST forget-commands': (_, b) => { const { [String(b.folder)]: gone, ...rest } = settings.allowed || {}; saveSettings({ allowed: rest }); },
  'GET models': async () => { const [all, see] = await Promise.all([overview({ usedGB: stats.memoryGB }), vision()]); return { ...all, vision: { ...see, models: see.models.map((m) => ({ ...m, bench: result(keyOf('vision', m.id)) })) } }; },
  // Tests one model, or all of a kind that fit. It runs on in the background, and its state is part of the state above.
  'POST test-models': async (_, b) => {
    await stopSetup();
    const kind = b.kind === 'vision' ? 'vision' : 'code', all = kind === 'vision' ? (await vision()).models.filter((m) => m.fits) : (await overview({ usedGB: stats.memoryGB })).models.filter((m) => ['good', 'slow'].includes(m.fit));
    startTrials(kind, b.id ? all.filter((m) => m.id === b.id) : all);
  },
  ...helpers.api,
  'POST stop-test': () => stopTrials(),
  // The model that looks at pictures. Nothing is picked until the person does it.
  'POST use-eyes': (_, b) => pickEyes(String(b.id || '')),
  'POST get-eyes': (_, b) => { needOnline(); return getEyes(String(b.id || '')); },
  'POST use': async (_, b) => {
    const memoryCapGB = b.memoryCapGB === undefined ? settings.memoryCapGB : limitFrom(b.memoryCapGB);
    const m = (await overview({ limitGB: memoryCapGB })).models.find((x) => x.id === b.id);
    if (!m) throw new Error('That model is no longer installed.');
    if (!['good', 'slow'].includes(m.fit)) throw new Error(m.reason + '.');
    saveSettings({ model: m.id, modelName: m.name, memoryCapGB });
  },
  'POST get-model': (_, b) => { needOnline(); startDownload(b.id); },
  'GET shop': (q) => { needOnline(); return browse(q.search, q.count); },
  'POST get-from-shop': async (_, b) => { needOnline(); fetchModel(await pick(String(b.id), String(b.file))); },
  'POST cancel-model': () => cancelDownload(),
  'POST caffeine': (_, b) => setAwake(!!b.on),
  // The model on a team's server. With more than one there, the person picks. The key is never given back.
  'POST join-server': (_, b) => join(String(b.url || '').trim(), String(b.key || '').trim(), String(b.model || '')).then(() => ({ names: [] }), (e) => { if (e.names) return { names: e.names }; throw e; }),
  'POST use-server': () => pickRemote(),
  'POST leave-server': () => leave(),
  'POST block-internet': (_, b) => block(!!b.on),
  // Programs by others, such as OpenClaw. They download and start in the background, and the state above tells how it goes.
  'POST get-accessory': (_, b) => { A.install(String(b.id)); },
  'POST start-accessory': (_, b) => { A.start(String(b.id)).catch(() => {}); },
  'POST stop-accessory': (_, b) => A.stop(String(b.id)),
  'POST open-accessory': (_, b) => ({ url: A.address(String(b.id)) }),
  'POST accessory-online': (_, b) => { if (b.on) needOnline(); A.setOnline(String(b.id), !!b.on).catch(() => {}); },
  'POST remove-accessory': (_, b) => A.remove(String(b.id), !!b.files),
  'POST free': () => { free(); unload(); },
  // Whether macOS lets the helper use other apps. Asking shows the window of macOS that leads to the right setting.
  'GET hands': async () => ({ there: there(), may: await may() }),
  'POST ask-hands': async () => { await may(true); },
  'POST forget-app': (_, b) => saveSettings({ apps: (settings.apps || []).filter((x) => x.id !== b.id) }),
  'POST pause-patchling': () => pausePatchling(),
  'POST settings': (_, b) => {
    const p = {};
    if (b.memoryCapGB !== undefined) p.memoryCapGB = limitFrom(b.memoryCapGB);
    if (MODES.includes(b.mode)) p.mode = b.mode;
    if (b.think !== undefined) p.think = !!b.think;
    if (b.computer !== undefined) p.computer = !!b.computer;
    if (['normal', 'short', 'explain'].includes(b.style)) p.style = b.style;
    if (b.idleSeconds !== undefined) p.idleSeconds = Math.min(3600, Math.max(30, Math.round(+b.idleSeconds) || 180));
    saveSettings(p);
  },
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(body); };
  // The Host check stops websites reaching this server through DNS tricks.
  if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) return send(403, '{}');
  if (!url.pathname.startsWith('/api/')) return send(404, '{}');
  if (!same(req.headers['x-token'])) return send(401, '{"error":"Not signed in"}');
  try {
    let body = '';
    req.setEncoding('utf8'); const most = url.pathname === '/api/send' ? 4e7 : 1e6; // a message can have pictures
    for await (const c of req) { body += c; if (body.length > most) throw new Error('That is too long.'); }
    const h = api[`${req.method} ${url.pathname.slice(5)}`];
    if (!h) return send(404, '{"error":"Not found"}');
    send(200, JSON.stringify((await h(Object.fromEntries(url.searchParams), body ? JSON.parse(body) : {})) ?? {}));
  } catch (e) { send(400, JSON.stringify({ error: e.message })); }
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? 'Patchling Code is already running.' : e.message); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => console.log(`Patchling Code: http://127.0.0.1:${PORT}/#${token}`));
const quit = () => { unload(); process.exit(0); }; // background commands and MCP servers end along with it
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, quit);
// The app holds this pipe open; if it dies, so do we, and the model with us.
if (process.env.PATCHLING_PARENT) process.stdin.resume().on('end', quit);
