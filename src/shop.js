import path from 'node:path';
import { settings } from './config.js';
import { installed } from './models.js';
import { MODELS_DIR, HUB, freeDisk, SPARE } from './suggest.js';
import { judge, runners } from './compat.js';

// The models LM Studio offers: its own collection on Hugging Face, most downloaded first. Each one is judged for this Mac
// from its description alone, so people see what would work before they download anything.
export const SHELF = 'lmstudio-community';
const GB = 1024 ** 3, lists = new Map(), details = new Map(), OLD = 10 * 60000;
async function json(url) {
  const r = await fetch(HUB + url, { signal: AbortSignal.timeout(20000) }).catch(() => { throw new Error('Could not reach the model shop. Check your connection.'); });
  if (!r.ok) throw new Error(r.status === 429 ? 'The model shop is busy. Try again in a few minutes.' : 'The model shop did not answer. Try again later.');
  return r.json();
}
async function list(search, count) {
  const key = `${search}|${count}`, had = lists.get(key); if (had && Date.now() - had.at < OLD) return had.all;
  const q = new URLSearchParams({ author: SHELF, filter: 'gguf', sort: 'downloads', direction: '-1', limit: String(count), ...(search && { search }) }); for (const x of ['downloads', 'gguf', 'sha']) q.append('expand[]', x);
  const all = (await json(`/api/models?${q}`)).filter((m) => m.id?.startsWith(`${SHELF}/`)); lists.set(key, { at: Date.now(), all }); return all;
}
// Its files, one entry for each size it comes in. Large ones are split over several files.
export function sizes(siblings) {
  const out = new Map();
  for (const f of siblings || []) {
    const m = f.rfilename.match(/^([\w.+-]+?)(-\d{5}-of-(\d{5}))?\.gguf$/); if (!m || /mmproj|^dflash-|^mtp-/i.test(f.rfilename) || !f.size) continue;
    const x = out.get(m[1]) || { name: m[1], files: [], bytes: 0, parts: +m[3] || 1 }; x.files.push(f.rfilename); x.bytes += f.size; out.set(m[1], x);
  }
  return [...out.values()].filter((x) => x.files.length === x.parts).sort((a, b) => a.bytes - b.bytes);
}
const label = (name) => name.match(/((?:IQ|Q|MXFP|NVFP|INT|BF|F)\d+(?:_[A-Z0-9]+)*)$/i)?.[1].toUpperCase() || name;
async function detail(m) { const key = `${m.id}@${m.sha}`; if (!details.has(key)) details.set(key, sizes((await json(`/api/models/${m.id}/revision/${m.sha}?blobs=true`)).siblings)); return details.get(key); }
// "35B-A3B" in a name means it uses 3 of its 35 billion numbers for each word, so it writes faster than its size suggests.
function slice(name, arch) { const m = name.match(/(\d+(?:\.\d+)?)B-A(\d+(?:\.\d+)?)B/i); return m ? { experts: +m[1], used: +m[2] } : arch === 'gpt-oss' ? { experts: 32, used: 4 } : {}; }
export function weigh(m, choices, { limitGB, runner, have = [], disk = Infinity }) {
  const name = m.id.split('/')[1].replace(/-GGUF$/i, ''), g = m.gguf || {}, f = { arch: g.architecture, context: g.context_length, tools: /tools/.test(g.chat_template || ''), ...slice(name, g.architecture) };
  const all = choices.map((c) => {
    const x = judge({ format: 'GGUF', sizeGB: c.bytes / GB, source: 'LM Studio' }, f, { limitGB, contextTokens: 5000, runner }), here = have.find((h) => h.name === c.name && !h.problem);
    return { file: c.name, label: label(c.name), sizeGB: c.bytes / 1e9, fit: x.fit, reason: x.reason, speed: x.speed ?? null, memoryGB: x.comfortGB ? Math.max(x.needsGB, Math.min(x.comfortGB, limitGB)) : null, installed: here?.id || '', blocked: !here && disk < c.bytes + SPARE ? `Needs ${Math.ceil((c.bytes + SPARE - disk) / 1e9)} GB more free disk space` : '' };
  });
  // 4 bits is what LM Studio suggests too: nearly as good as the larger ones, but lighter and quicker.
  const best = all.findLast((c) => c.fit === 'good' && /^(Q4|IQ4|INT4|MXFP4)/.test(c.label)) || all.find((c) => c.fit === 'good') || all.find((c) => c.fit === 'slow') || all[0];
  return { id: m.id, name, downloads: m.downloads || 0, page: `https://huggingface.co/${m.id}`, fit: best?.fit || 'no', reason: best?.reason || 'It has no files that run here', best: best?.file || '', choices: all };
}
export async function browse(search = '', count = 30) {
  const runner = runners(), found = await list(String(search).trim().slice(0, 80), Math.min(100, Math.max(10, +count || 30))), have = await installed(), disk = freeDisk(), limitGB = settings.memoryCapGB, models = [], todo = [...found.entries()];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let x; (x = todo.shift()); ) {
      const [i, m] = x, first = weigh(m, [{ name: 'x', bytes: GB }], { limitGB, runner });
      // What cannot run here at any size needs no closer look.
      models[i] = first.fit === 'no' ? { ...first, best: '', choices: [] } : weigh(m, await detail(m).catch(() => []), { limitGB, runner, have, disk });
    }
  }));
  const rank = { good: 0, slow: 1, big: 2, no: 3 };
  return { limitGB, more: found.length >= count && count < 100, models: models.sort((a, b) => rank[a.fit] - rank[b.fit] || b.downloads - a.downloads) };
}
// The one to download, looked up again here, so only files of this shop can be asked for.
export async function pick(id, file) {
  if (!new RegExp(`^${SHELF}/[\\w.-]+$`).test(id || '')) throw new Error('That model is not in the shop.');
  const m = await json(`/api/models/${id}`), c = (await detail({ id, sha: m.sha })).find((x) => x.name === file); if (!c) throw new Error('That model is no longer in the shop.');
  return { id: `${id}/${c.name}`, part: c.name, name: c.name, repo: id, rev: m.sha, files: c.files, bytes: c.bytes, dir: path.join(MODELS_DIR, c.name) };
}
