import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { settings } from './config.js';
import { installed } from './models.js';

// Judges models from their files alone. Nothing is loaded, so this takes a moment, not minutes.

// Memory bandwidth in GB/s is what limits how fast a model writes on Apple silicon.
const BANDWIDTH = { M1: 68, M2: 100, M3: 100, M4: 120, M5: 153, 'M1 Pro': 200, 'M2 Pro': 200, 'M3 Pro': 150, 'M4 Pro': 273, 'M1 Max': 400, 'M2 Max': 400, 'M3 Max': 300, 'M4 Max': 410, 'M1 Ultra': 800, 'M2 Ultra': 800, 'M3 Ultra': 800 };
const chip = os.cpus()[0].model.replace('Apple ', '');
const bandwidth = BANDWIDTH[chip] || 100;

// Checked against real runs on an M3: Ornith 9B 12 tokens/s, gpt-oss 20B 22, qwen3-coder 30B 26.
// Mixture-of-experts models only read a slice of their weights for each token.
export function writeSpeed(bytes, experts = 0, used = 0, bw = bandwidth) {
  const share = experts > 1 && used ? Math.min(1, used / experts + 0.07) : 1;
  return (bw * 0.62) / ((bytes / 1e9) * share);
}
// A typical small fix reads about 5,300 tokens and writes 2,800; reading runs about 10 times faster.
export const minutesPerFix = (speed) => (5300 / (speed * 10) + 2800 / speed) / 60;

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
    let images = false;
    for (let i = 0; i < tensors; i++) { if (/^(v|mm)\./.test(str())) { images = true; break; } const d = u32(); pos += d * 8 + 12; }
    const arch = meta['general.architecture'], g = (k) => meta[`${arch}.${k}`];
    return { arch, images, context: g('context_length'), experts: g('expert_count'), used: g('expert_used_count'), tools: /tools/.test(meta['tokenizer.chat_template'] || '') };
  } finally { fs.closeSync(fd); }
}
function readMLX(dir) {
  const read = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } };
  const c = JSON.parse(read('config.json')), t = { ...c, ...c.text_config };
  return { arch: c.model_type, context: t.max_position_embeddings, experts: t.num_experts || t.num_local_experts || t.n_routed_experts, used: t.num_experts_per_tok, tools: /tools/.test(read('chat_template.jinja') + read('tokenizer_config.json')) };
}

// Which model families the installed runners know, read from the runners themselves.
const which = (b) => { try { return fs.realpathSync(execFileSync('/usr/bin/which', [b], { encoding: 'utf8' }).trim()); } catch { return null; } };
let families;
function runners() {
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

export function judge(m, f, { limitGB, contextTokens, runner }) {
  if (m.problem) return { fit: 'no', reason: m.problem };
  if (!(m.format === 'GGUF' ? runner.llama : runner.mlx)) return { fit: 'no', reason: `Needs ${m.format === 'GGUF' ? 'llama.cpp' : 'mlx-lm'}, which is not installed` };
  if (!runner.knows(m.format, f.arch)) return { fit: 'no', reason: `Your ${m.format === 'GGUF' ? 'llama.cpp' : 'mlx-lm'} does not support this model type (${f.arch})` };
  if (f.images) return { fit: 'no', reason: 'Packaged with image parts that only Ollama can load' };
  if (!f.tools) return { fit: 'no', reason: m.source === 'Ollama' ? 'Its tool setup is not in the model file, so it only works inside Ollama' : 'Cannot use tools, which fixing code needs' };
  if (f.context && f.context < contextTokens + 5000) return { fit: 'no', reason: 'Its memory for a conversation is too short' };
  const speed = writeSpeed(m.sizeGB * 1024 ** 3, f.experts, f.used), minutes = minutesPerFix(speed), out = { speed, minutes };
  if (m.needsGB > limitGB) return { ...out, fit: 'big', reason: `Needs about ${Math.ceil(m.needsGB)} GB, over your ${limitGB} GB limit` };
  if (minutes > 15) return { ...out, fit: 'slow', reason: 'Would run, but slowly' };
  return { ...out, fit: 'good', reason: 'Good fit' };
}

// More weight data generally means a more capable model, so take the largest that fits comfortably.
export const pick = (models) => models.filter((m) => m.fit === 'good').sort((a, b) => b.sizeGB - a.sizeGB)[0];

export async function overview() {
  const runner = runners(), rank = { good: 0, slow: 1, big: 2, no: 3 };
  const models = (await installed()).map((m) => {
    let f = {}; if (!m.problem) try { f = facts(m); } catch { m.problem = 'The model file could not be read'; }
    return { ...m, ...judge(m, f, { limitGB: settings.memoryCapGB, contextTokens: settings.contextTokens, runner }) };
  }).sort((a, b) => rank[a.fit] - rank[b.fit] || a.sizeGB - b.sizeGB);
  return { chip: os.cpus()[0].model, memoryGB: Math.round(os.totalmem() / 1024 ** 3), models, best: pick(models)?.id || null };
}
