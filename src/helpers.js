import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOME, readJSON, writeJSON } from './config.js';
import { byItself } from './ondisk.js';

// A helper is a tiny model made for one big model. It guesses the next few words and the big model checks them all at once,
// which can be quicker than writing them one by one. Wrong guesses are thrown away, so answers stay as good. Whether it is
// quicker depends on the model and the Mac, and sometimes it is slower. So it is measured, and only used when it helps.
const GB = 1024 ** 3, usual = [path.join(os.homedir(), '.patchling'), path.join(os.homedir(), '.patchling-code')], own = path.join(HOME, 'helpers');
export const HELPERS_DIR = own;
const DIRS = usual.includes(HOME) ? [...new Set([own, ...usual.map((d) => path.join(d, 'helpers'))])] : [own]; // both apps use the same ones
const FROM = ['unsloth', 'ggml-org', 'lmstudio-community']; // who publishes helpers next to the models they were made for
const KINDS = ['dflash', 'eagle3', 'dspark', 'mtp'], FILE = new RegExp(`(?:^|/)(${KINDS.join('|')})-[\\w.-]+\\.gguf$`, 'i');
export const isHelper = (file) => FILE.test(file);

// The name of a model without how it was packed: "Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002.gguf" is a "Qwen4-35B-A3B".
export const baseOf = (model) => path.basename(model || '').replace(/\.gguf$/i, '').replace(/-\d{5}-of-\d{5}$/, '').replace(/[-.](?:UD-)?(?:IQ|Q|MXFP|NVFP|INT|BF|F)\d+(?:[-_.].*)?$/i, '').replace(/-abliterated$/i, '').replace(/^[A-Za-z]+\.(?=[A-Z])/, '');
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

const trialFile = path.join(HOME, 'helpers.json'), known = readJSON(trialFile, {}); // for each model: how fast it was with and without, and what the person chose
const save = () => { try { writeJSON(trialFile, known); } catch {} };
export const forced = { to: '', guesses: 0 }; // while it is measured: 'on' or 'off', and how many words it guesses at once (0 is what llama.cpp does by itself, 3)
// A DFlash helper guesses all its words in one go, so more of them cost it little. For code that can be a lot quicker, so both are measured.
export const guessesOf = (model) => (/^draft-dflash/.test(mine(model)?.type || '') ? [0, 7] : [0]);

export function mine(model) {
  if (!/\.gguf$/i.test(model || '')) return null; const base = baseOf(model);
  for (const top of DIRS) { let all = []; try { all = fs.readdirSync(top); } catch {} for (const d of all) {
    if (d.startsWith('.')) continue; const dir = path.join(top, d), h = readJSON(path.join(dir, 'helper.json'), null); if (!h || !same(h.base, base)) continue;
    const file = path.join(dir, h.file); try { if (fs.statSync(file).size === h.bytes) return { ...h, file, dir, GB: h.bytes / GB }; } catch {}
  } }
  return null;
}
const wanted = (model) => (forced.to ? forced.to === 'on' : known[model]?.choice ? known[model].choice === 'on' : known[model]?.faster === true);
// The helper a model runs with, when there is one and it helps.
export function helperFor(model) {
  const h = mine(model), n = forced.to ? forced.guesses : known[model]?.guesses;
  return h && wanted(model) ? { file: h.file, GB: h.GB, args: ['--spec-type', h.type, '-md', h.file, '-ngld', '999', ...(n ? ['--spec-draft-n-max', String(n)] : [])] } : null;
}
export function measuredHelper(model, r) { known[model] = { ...r, faster: r.with > r.without * 1.05, at: Date.now() }; // a new measurement counts for more than an old choice
  save(); }
export function chooseHelper(model, on) { known[model] = { ...known[model], choice: on ? 'on' : 'off' }; save(); }
export function removeHelper(model) { const h = mine(model); if (!h) throw new Error('That helper is not installed any more.'); fs.rmSync(h.dir, { recursive: true, force: true }); delete known[model]; save(); }

// For the Models page: the helpers that are here, and how they do.
export const helpersHere = (models) => models.flatMap((m) => { const h = mine(m.id), k = known[m.id] || {}; return h ? [{ model: m.id, name: m.name, sizeGB: h.bytes / 1e9, page: `https://huggingface.co/${h.repo}`, on: wanted(m.id), without: k.without ?? null, with: k.with ?? null, problem: k.problem || '', byItself: byItself(m.id) }] : []; });

// DFlash comes in two kinds that have the same name. Only the newer one has a selector.
const typeOf = (kind, file) => { if (kind !== 'dflash') return `draft-${kind}`; const b = Buffer.alloc(4 << 20), f = fs.openSync(file, 'r'); let n; try { n = fs.readSync(f, b, 0, b.length, 0); } finally { fs.closeSync(f); } return b.subarray(0, n).includes('dflash.selector_rank') ? 'draft-dflash2' : 'draft-dflash'; };
const looked = new Map();
// Looks at the publishers' own pages for a helper that was made for this model.
export async function findHelper(model, hub, signal = AbortSignal.timeout(20000)) {
  const base = baseOf(model); if (looked.has(base)) return looked.get(base); let answered = false;
  for (const owner of FROM) {
    const r = await fetch(`${hub}/api/models/${owner}/${encodeURIComponent(base)}-GGUF?blobs=true`, { signal }).catch(() => null); if (r && r.status < 500 && r.status !== 429) answered = true; if (!r?.ok) continue;
    const j = await r.json(), files = (j.siblings || []).filter((f) => isHelper(f.rfilename) && f.size && f.lfs?.sha256), kindOf = (f) => f.rfilename.match(FILE)[1].toLowerCase(), rank = (f) => KINDS.indexOf(kindOf(f)) * 10 + (/Q4/i.test(f.rfilename) ? 0 : /Q8/i.test(f.rfilename) ? 1 : 2);
    const f = files.sort((a, b) => rank(a) - rank(b) || a.size - b.size)[0]; if (!f || !/^[0-9a-f]{40}$/.test(j.sha || '')) continue;
    const kind = kindOf(f), id = `helper-${base.toLowerCase()}`, dir = path.join(own, id), repo = `${owner}/${base}-GGUF`, name = f.rfilename.split('/').at(-1);
    const h = { id, name: `Helper for ${base}`, repo, rev: j.sha, file: f.rfilename, bytes: f.size, dir, part: id, by: owner, after: () => { const at = path.join(dir, name); if (f.rfilename !== name) fs.renameSync(path.join(dir, f.rfilename), at); writeJSON(path.join(dir, 'helper.json'), { base, file: name, bytes: f.size, type: typeOf(kind, at), repo, rev: j.sha }); } };
    looked.set(base, h); return h;
  }
  if (!answered) throw new Error('Could not reach Hugging Face. Check your connection.'); looked.set(base, null); return null;
}
