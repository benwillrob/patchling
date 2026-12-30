import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import https from 'node:https';
import http from 'node:http';
import { HOME } from './config.js';

// Quick models people can add. Speed comes from how much of a model is read for each word:
// "experts" models read only a slice, so they write faster than their size suggests.
// Each one is pinned to an exact version, and every large file is checked after download.
export const MODELS_DIR = path.join(HOME, 'models');
export const HUB = process.env.PATCHLING_HUB || 'https://huggingface.co';
const GB = 1024 ** 3;
export const CATALOG = [
  { id: 'lfm2.5-8b', name: 'LFM2.5 8B', match: /lfm2\.5-8b/i, repo: 'mlx-community/LFM2.5-8B-A1B-MLX-4bit', rev: '146590a491db88581884033023f51f6b49a27b89', format: 'MLX', arch: 'lfm2_moe', bytes: 4782170763, experts: 32, used: 4, note: 'Small and very quick, but its maker publishes no bug-fixing scores. Try it on simple bugs.' },
  { id: 'ornith-1.5-9b', name: 'Ornith 1.5 9B', match: /ornith-1\.5-9b/i, repo: 'ornith-ai/Ornith-1.5-9B-MLX-4bit', rev: 'a48173b246ac705be75c05bedf1a0666db522d53', format: 'MLX', arch: 'qwen3_5', bytes: 5058150488, note: 'The strongest published bug-fixing scores for its size.' },
  { id: 'gpt-oss-20b', name: 'gpt-oss 20B', match: /gpt-oss.20b/i, repo: 'ggml-org/gpt-oss-20b-GGUF', rev: '41e8a94d15d62070b36cf4553a0250717ecf46b8', file: 'gpt-oss-20b-MXFP4.gguf', format: 'GGUF', arch: 'gpt-oss', bytes: 12109566624, experts: 32, used: 4, note: 'Quick for its size. Published bug-fixing scores are below Ornith 1.5 9B.' },
  { id: 'qwen3-coder-30b', name: 'Qwen3 Coder 30B', match: /qwen3.coder.*30b/i, repo: 'mlx-community/Qwen3-Coder-30B-A3B-Instruct-4bit', rev: '6e302ea604ad9ab206367e2c501d1571023e7b6d', format: 'MLX', arch: 'qwen3_moe', bytes: 17195773167, experts: 128, used: 8, note: 'Made for code and quick for its size, but needs a lot of memory.' },
].map((m) => ({ ...m, sizeGB: m.bytes / GB }));

export const SPARE = 5 * GB; // always left free on the disk
export const freeDisk = () => { fs.mkdirSync(MODELS_DIR, { recursive: true }); const s = fs.statfsSync(MODELS_DIR); return s.bavail * s.bsize; };

// Models not installed yet that fit this Mac and clearly beat the speed of what it would use now.
export function quicker(judged, installed, { maxGB, reference, disk = freeDisk() }) {
  return judged.filter((m) => m.needsGB && m.needsGB <= maxGB && ['good', 'big'].includes(m.fit) && m.minutes <= 15)
    .filter((m) => !installed.some((x) => m.match.test(x.name) && x.fit !== 'no'))
    .filter((m) => !reference || m.speed >= reference.speed * 1.4)
    .sort((a, b) => b.speed - a.speed).slice(0, 3)
    .map((m) => ({ id: m.id, name: m.name, note: m.note, sizeGB: m.bytes / 1e9, memoryGB: Math.min(maxGB, m.comfortGB), speed: m.speed, minutes: m.minutes, times: reference ? m.speed / reference.speed : null, page: `https://huggingface.co/${m.repo}`,
      blocked: disk < m.bytes + SPARE ? `Needs ${Math.ceil((m.bytes + SPARE - disk) / 1e9)} GB more free disk space` : '' }));
}

export const arrived = { tell: () => {} }; // who wants to know that a model was downloaded, and its folder
export const download = { id: null, name: '', done: 0, total: 0, problem: '' };
let stop = null;
export function cancelDownload() { stop?.abort(); }

// A free Hugging Face token raises the request limit. The app keeps it in the Keychain and hands it over
// for each download; here it lives only in memory and goes only to Hugging Face itself.
let key = '';
const auth = () => (key ? { authorization: `Bearer ${key}` } : {});
export async function checkToken(token) {
  if (!/^hf_[A-Za-z0-9]{10,200}$/.test(token || '')) throw new Error('That does not look like a Hugging Face token. It should start with hf_.');
  const r = await fetch(`${HUB}/api/whoami-v2`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) }).catch(() => { throw new Error('Could not reach Hugging Face. Check your connection.'); });
  if (!r.ok) throw new Error(r.status === 401 ? 'Hugging Face did not accept that token.' : 'Hugging Face could not check the token just now. Try again later.');
  return { name: String((await r.json()).name || 'your account') };
}

// Node's fetch is about 20 times slower than this for these files (3 against 60 MB a second here).
function open(url, headers, signal, hops = 0) {
  return new Promise((ok, no) => {
    const u = new URL(url);
    (u.protocol === 'http:' ? http : https).get(u, { headers, signal }, (r) => {
      if (r.statusCode < 300 || r.statusCode >= 400 || !r.headers.location) return ok(r);
      r.resume(); if (hops > 5) return no(new Error('Too many redirects.'));
      const to = new URL(r.headers.location, u), { authorization, ...rest } = headers;
      if (u.protocol === 'https:' && to.protocol !== 'https:') return no(new Error('The download was sent somewhere unsafe.'));
      open(to, to.origin === u.origin ? headers : rest, signal, hops + 1).then(ok, no); // the token never follows to another site
    }).on('error', no);
  });
}

export function startDownload(id, token = '') {
  const m = CATALOG.find((x) => x.id === id);
  if (!m) throw new Error('Unknown model.');
  return fetchModel(m, token);
}
export function fetchModel(m, token = '') {
  if (stop) throw new Error('Another model is still downloading.');
  if (freeDisk() < m.bytes + SPARE) throw new Error('There is not enough free disk space for this model.');
  key = /^hf_[A-Za-z0-9]+$/.test(token) ? token : '';
  stop = new AbortController(); Object.assign(download, { id: m.id, name: m.name, done: 0, total: m.bytes, problem: '' });
  return get(m, stop.signal).then(() => { m.after?.(); download.id = null; arrived.tell(dirOf(m), m); }, (e) => { download.problem = stop.signal.aborted ? '' : e.message; download.id = null; }).finally(() => { stop = null; key = ''; });
}

const dirOf = (m) => m.dir || path.join(MODELS_DIR, m.repo.split('/')[1]);
async function get(m, signal) {
  const list = await fetch(`${HUB}/api/models/${m.repo}/revision/${m.rev}?blobs=true`, { signal, headers: auth() });
  if (!list.ok) throw new Error('Could not reach the model site. Check your connection.');
  const files = (await list.json()).siblings.filter((f) => (m.files ? m.files.includes(f.rfilename) : m.file ? f.rfilename === m.file : /^[\w.-]+\.(safetensors|json|jinja|txt|model)$/.test(f.rfilename)));
  if (!files.length) throw new Error('The model files were not found.');
  const part = path.join(MODELS_DIR, `.${m.part || m.id}.part`), dir = dirOf(m);
  fs.mkdirSync(part, { recursive: true }); fs.mkdirSync(path.dirname(dir), { recursive: true });
  download.total = files.reduce((n, f) => n + (f.size || 0), 0);
  let before = 0;
  for (const f of files) { fs.mkdirSync(path.dirname(path.join(part, f.rfilename)), { recursive: true }); await one(m, f, path.join(part, f.rfilename), before, signal); before += f.size || 0; download.done = before; }
  fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(part, dir);
}

// Carries on from where an interrupted download stopped, and refuses a file that does not match.
async function one(m, f, to, before, signal) {
  const hash = crypto.createHash('sha256'); let have = 0;
  if (fs.existsSync(to)) for await (const c of fs.createReadStream(to)) { hash.update(c); have += c.length; }
  if (have > f.size) { fs.rmSync(to); return one(m, f, to, before, signal); }
  if (have < f.size) {
    const r = await open(`${HUB}/${m.repo}/resolve/${m.rev}/${f.rfilename}`, { ...auth(), ...(have && { range: `bytes=${have}-` }) }, signal);
    if (r.statusCode === 429) throw new Error('Hugging Face is limiting downloads. Add a token in Settings, or try again later.');
    if (![200, 206].includes(r.statusCode)) { r.resume(); throw new Error('The download was refused. Try again later.'); }
    if (have && r.statusCode !== 206) { r.destroy(); fs.rmSync(to); return one(m, f, to, before, signal); }
    const out = fs.openSync(to, 'a');
    try { for await (const c of r) { fs.writeSync(out, c); hash.update(c); have += c.length; download.done = before + have; } } finally { fs.closeSync(out); }
  }
  const want = f.lfs?.sha256;
  if (have !== f.size || (want && hash.digest('hex') !== want)) { fs.rmSync(to); throw new Error('A downloaded file was damaged and has been removed. Try again.'); }
}
