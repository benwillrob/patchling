import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { settings, maxMemoryGB, politeGB } from './config.js';
import { smallestGB, comfortableGB, contextFor, freeGB } from './memory.js';
import { measured } from './measured.js';
import { installed } from './models.js';
import { tableOf } from './ondisk.js';
import { CATALOG, quicker, freeDisk } from './suggest.js';
import { helperFor, helpersFor } from './helpers.js';
import { result } from './bench.js';
import { broken } from './broken.js';

// Judges models from their files alone. Nothing is loaded, so this takes a moment, not minutes.

// Memory bandwidth in GB/s is what limits how fast a model writes on Apple silicon.
const BANDWIDTH = { M1: 68, M2: 100, M3: 100, M4: 120, M5: 153, 'M1 Pro': 200, 'M2 Pro': 200, 'M3 Pro': 150, 'M4 Pro': 273, 'M1 Max': 400, 'M2 Max': 400, 'M3 Max': 300, 'M4 Max': 410, 'M1 Ultra': 800, 'M2 Ultra': 800, 'M3 Ultra': 800 };
const chip = os.cpus()[0].model.replace('Apple ', '');
// A chip newer than this list gets a careful guess for its class.
const bandwidth = BANDWIDTH[chip] || (/Ultra/.test(chip) ? 800 : /Max/.test(chip) ? 400 : /Pro/.test(chip) ? 200 : 100);

// Checked against real runs on an M3: Ornith 9B 12 tokens/s, gpt-oss 20B 22, qwen3-coder 30B 26.
// Mixture-of-experts models only read a slice of their weights for each token.
export function writeSpeed(bytes, experts = 0, used = 0, bw = bandwidth) {
  const share = experts > 1 && used ? Math.min(1, used / experts + 0.07) : 1;
  return (bw * 0.62) / ((bytes / 1e9) * share);
}
// A typical small fix reads about 5,300 tokens and writes 2,800; reading runs about 10 times faster.
export const minutesPerFix = (write, read = write * 10) => (5300 / read + 2800 / write) / 60;

// How much faster or slower this Mac is than the estimates, from the models it has really run.
export function correction(pairs) {
  const r = pairs.map(([real, guess]) => real / guess).sort((a, b) => a - b);
  return r.length ? Math.min(3, Math.max(0.3, r[r.length >> 1])) : 1;
}

// Minimal GGUF header reader: settings first, then tensor names.
export function readGGUF(file) {
  const fd = fs.openSync(file, 'r');
  try {
    let buf = Buffer.alloc(0), base = 0, pos = 0;
    const need = (n) => {
      if (pos + n <= base + buf.length && pos >= base) return pos - base;
      const next = Buffer.alloc(Math.max(n, 1 << 20)); const got = fs.readSync(fd, next, 0, next.length, pos);
      if (got < n) throw new Error('File ends early');
      buf = next.subarray(0, got); base = pos; return 0;
    };
    const u32 = () => { const o = need(4); pos += 4; return buf.readUInt32LE(o); };
    const u64 = () => { const o = need(8); pos += 8; return Number(buf.readBigUInt64LE(o)); };
    const str = () => { const n = u64(); if (n > 1e7) throw new Error('Bad file'); const o = need(n); pos += n; return buf.toString('utf8', o, o + n); };
    const width = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
    const value = (t) => {
      if (t === 8) return str();
      if (t === 9) { const of = u32(), n = u64(); if (of === 8 || of === 9) for (let i = 0; i < n; i++) value(of); else pos += n * width[of]; return null; }
      if (!width[t]) throw new Error('Bad file');
      if (t === 4) return u32(); if (t === 10) return u64();
      pos += width[t]; return null;
    };
    if (u32() !== 0x46554747) throw new Error('Not a GGUF file');
    u32(); const tensors = u64(), pairs = u64(), meta = {};
    for (let i = 0; i < pairs; i++) { const k = str(), v = value(u32()); if (v !== null) meta[k] = v; }
    let images = false, experts = false, layers = false;
    for (let i = 0; i < tensors; i++) { const n = str(); if (/^(v|mm)\./.test(n)) { images = true; break; } if (/_exps\.weight$|\.ffn_down\.\d+\.weight$/.test(n)) experts = true; if (n === 'per_layer_token_embd.weight') layers = true; const d = u32(); pos += d * 8 + 12; }
    const arch = meta['general.architecture'], g = (k) => meta[`${arch}.${k}`];
    // Some models are handed out with their largest parts in files of another kind, for one special program.
    const partial = !images && ((g('expert_count') > 1 && !experts) || (g('embedding_length_per_layer_input') > 0 && !layers && !tableOf(file)));
    return { arch, images, partial, context: g('context_length'), experts: g('expert_count'), used: g('expert_used_count'), tools: /tools/.test(meta['tokenizer.chat_template'] || '') };
  } finally { fs.closeSync(fd); }
}
// mlx-lm can only read tool calls written in a style it knows. Others load, but their calls are lost.
const STYLES = /<minimax:tool_call>|<\|tool_call>|<start_function_call>|<longcat_tool_call>|<arg_key>|<\|tool_list_start\|>|<\|tool_call_start\|>|<tool_call>|<\|tool_calls_section_begin\|>|<function name="|\[TOOL_CALLS\]|<atem:function_calls>|tool_parser_type/;
export const readable = (template) => STYLES.test(template);
function readMLX(dir) {
  const read = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } };
  const c = JSON.parse(read('config.json')), t = { ...c, ...c.text_config }, chat = read('chat_template.jinja') + read('tokenizer_config.json');
  return { arch: c.model_type, context: t.max_position_embeddings, experts: t.num_experts || t.num_local_experts || t.n_routed_experts, used: t.num_experts_per_tok, tools: /tools/.test(chat), unreadable: !readable(chat) };
}

// Which model families the installed runners know, read from the runners themselves.
const which = (b) => { try { return fs.realpathSync(execFileSync('/usr/bin/which', [b], { encoding: 'utf8' }).trim()); } catch { return null; } };
let families;
export function runners() {
  if (families) return families;
  const llama = which('llama-server'), mlx = which('mlx_lm.server'); let lib = null, known = null;
  if (llama) for (const d of [path.join(path.dirname(llama), '../lib'), path.dirname(llama)]) try { const f = fs.readdirSync(d).find((x) => /^libllama(\.\d+)*\.dylib$/.test(x)); if (f) { lib = fs.readFileSync(path.join(d, f)); break; } } catch {}
  if (mlx) try {
    const root = path.join(path.dirname(fs.readFileSync(mlx, 'utf8').split('\n')[0].slice(2).trim()), '../lib');
    const py = fs.readdirSync(root).find((d) => d.startsWith('python3'));
    known = new Set(fs.readdirSync(path.join(root, py, 'site-packages/mlx_lm/models')).map((f) => f.replace(/\.py$/, '')));
  } catch {}
  // Unknown stays "yes": only rule a model out on real evidence.
  return (families = { llama: !!llama, mlx: !!mlx, knows: (format, arch) => format === 'GGUF' ? !lib || lib.includes(Buffer.from(`\0${arch}\0`)) : !known || known.has(arch) });
}

const cache = new Map();
function facts(m) {
  const key = m.id + m.sizeGB;
  if (!cache.has(key)) cache.set(key, m.format === 'GGUF' ? readGGUF(m.id) : readMLX(m.id));
  return cache.get(key);
}

export function judge(m, f, { limitGB, contextTokens, runner, real, overheadGB, factor = 1 }) {
  if (m.problem) return { fit: 'no', reason: m.problem };
  if (!(m.format === 'GGUF' ? runner.llama : runner.mlx)) return { fit: 'no', reason: `Needs ${m.format === 'GGUF' ? 'llama.cpp' : 'mlx-lm'}, which is not installed` };
  if (!runner.knows(m.format, f.arch)) return { fit: 'no', reason: `Your ${m.format === 'GGUF' ? 'llama.cpp' : 'mlx-lm'} does not support this model type (${f.arch})` };
  if (f.partial) return { fit: 'no', reason: 'Parts of this model are missing from its file' };
  if (f.images) return { fit: 'no', reason: 'Packaged with image parts that only Ollama can load' };
  if (!f.tools) return { fit: 'no', reason: m.source === 'Ollama' ? 'Its tool setup is not in the model file, so it only works inside Ollama' : 'Cannot use tools, which fixing code needs' };
  if (f.unreadable) return { fit: 'no', reason: 'mlx-lm cannot read its tool calls. A GGUF version may work' };
  if (f.context && f.context < contextTokens + 5000) return { fit: 'no', reason: 'Its memory for a conversation is too short' };
  const speed = real?.write || writeSpeed(m.sizeGB * 1024 ** 3, f.experts, f.used) * factor, minutes = minutesPerFix(speed, real?.read);
  const size = m.sizeGB + (m.helperGB || 0), needsGB = smallestGB(size, overheadGB), out = { speed, minutes, measured: !!real, needsGB, comfortGB: Math.max(needsGB, comfortableGB(size, overheadGB)) };
  if (needsGB > limitGB) return { ...out, fit: 'big', reason: `Needs at least ${needsGB} GB, over your ${limitGB} GB limit` };
  if (minutes > 15) return { ...out, fit: 'slow', reason: 'Would run, but slowly' };
  return { ...out, fit: 'good', reason: 'Good fit' };
}

// More weight data generally means a more capable model, so prefer the largest that this Mac runs well.
// Suggests the model and the memory limit together, plus one step up for people who can spare more.
export function recommend(models, { politeGB, maxGB, freeGB = Infinity, totalGB }) {
  const usable = models.filter((m) => m.needsGB && m.minutes <= 15 && m.needsGB <= maxGB).sort((a, b) => b.sizeGB - a.sizeGB);
  const best = usable.find((m) => m.comfortGB <= politeGB) || usable.find((m) => m.needsGB <= politeGB) || usable.at(-1);
  if (!best) return null;
  const limit = (m, most) => Math.min(maxGB, Math.max(m.needsGB, Math.min(m.comfortGB, Math.floor(most * 2) / 2)));
  const memoryGB = limit(best, politeGB), up = usable.filter((m) => m.sizeGB > best.sizeGB * 1.15).at(-1);
  const share = Math.round((memoryGB / totalGB) * 100);
  return {
    id: best.id, name: best.name, memoryGB,
    reason: memoryGB > politeGB ? `The lightest model you have that can do this, but it takes ${share}% of this Mac's memory while working.` : `The largest model you have that runs well here in ${share}% of this Mac's memory.`,
    now: freeGB - 2 < memoryGB ? 'Your Mac is short on memory right now. Fixes will run with shorter conversations until you close something.' : '',
    up: up ? { id: up.id, name: up.name, memoryGB: limit(up, maxGB), minutes: up.minutes } : null,
  };
}

export async function overview({ usedGB = 0, limitGB = settings.memoryCapGB } = {}) {
  const runner = runners(), rank = { good: 0, slow: 1, big: 2, no: 3 };
  const found = (await installed()).map((m) => {
    m.helperGB = helperFor(m.id)?.GB || 0;
    let f = {}; if (!m.problem) try { f = facts(m); } catch { m.problem = 'The model file could not be read'; }
    m.problem ||= broken(m.id);
    // Figures from real fixes come first, then the benchmark, then an estimate.
    const own = measured(m.id), b = result(m.id);
    return { m, f, b, speed: own.speed || (b?.write ? { read: b.read, write: b.write } : null), overheadGB: own.overheadGB };
  });
  const factor = correction(found.filter((x) => x.speed).map((x) => [x.speed.write, writeSpeed(x.m.sizeGB * 1024 ** 3, x.f.experts, x.f.used)]));
  const models = found.map(({ m, f, b, speed, overheadGB }) => ({ ...m, bench: b, ...judge(m, f, { limitGB, contextTokens: contextFor(m.sizeGB, limitGB, settings.maxContext), runner, real: speed, overheadGB, factor }) }))
    .sort((a, b) => rank[a.fit] - rank[b.fit] || a.sizeGB - b.sizeGB);
  const totalGB = Math.round(os.totalmem() / 1024 ** 3), pick = recommend(models, { politeGB, maxGB: maxMemoryGB, freeGB: freeGB() + usedGB, totalGB });
  const reference = models.find((m) => m.id === pick?.id);
  // The quickest model already here, when it clearly beats the recommended one.
  const quick = models.filter((m) => m.speed && m.needsGB <= maxMemoryGB && reference && m.speed >= reference.speed * 1.4).sort((a, b) => b.speed - a.speed)[0];
  const judged = CATALOG.map((m) => ({ ...m, ...judge(m, { arch: m.arch, experts: m.experts, used: m.used, tools: true }, { limitGB, contextTokens: 0, runner, factor }) }));
  return { quick: quick ? { id: quick.id, name: quick.name, memoryGB: Math.min(maxMemoryGB, quick.comfortGB), minutes: quick.minutes } : null, quicker: quicker(judged, models, { maxGB: maxMemoryGB, reference }), helpers: helpersFor(models, freeDisk()), chip: os.cpus()[0].model, memoryGB: totalGB, models, recommended: pick };
}
