import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOME } from './config.js';
import { isTable } from './ondisk.js';
import { isHelper } from './helpers.js';

const GB = 1024 ** 3, H = os.homedir();
const ls = (d) => { try { return fs.readdirSync(d).filter((f) => !f.startsWith('.')); } catch { return []; } };
const size = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
const entry = (name, source, format, file, bytes, problem) => ({ id: file, name, source, format, sizeGB: bytes / GB, problem: problem || null });

export function inspectFolder(dir, name, source) {
  const files = ls(dir), out = [];
  for (const f of files.filter((f) => f.endsWith('.gguf') && !/mmproj/i.test(f) && !isHelper(f))) {
    const shard = f.match(/^(.*)-(\d{5})-of-(\d{5})\.gguf$/);
    if (shard && shard[2] !== '00001') continue;
    const parts = shard ? Array.from({ length: +shard[3] }, (_, i) => `${shard[1]}-${String(i + 1).padStart(5, '0')}-of-${shard[3]}.gguf`) : [f];
    const missing = parts.some((p) => !size(path.join(dir, p)));
    out.push(entry(f.replace(/(-00001-of-\d+)?\.gguf$/, ''), source, 'GGUF', path.join(dir, f), parts.reduce((n, p) => n + (isTable(path.join(dir, p)) ? 0 : size(path.join(dir, p))), 0), missing && 'Download is incomplete'));
  }
  if (out.length || !files.includes('config.json')) return out;
  let config = {}, index; try { config = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')); } catch {}
  try { index = Object.values(JSON.parse(fs.readFileSync(path.join(dir, 'model.safetensors.index.json'), 'utf8')).weight_map); } catch {}
  const weights = [...new Set(index || files.filter((f) => f.endsWith('.safetensors') && !f.startsWith('downloading')))];
  const bytes = weights.reduce((n, f) => n + size(path.join(dir, f)), 0);
  if (!bytes && !files.some((f) => /\.part$|^downloading/.test(f))) return []; // only a config was ever fetched
  const missing = !weights.length || weights.some((f) => !size(path.join(dir, f)));
  return [entry(name, source, 'MLX', dir, bytes, missing ? 'Download is incomplete' : !config.quantization && !/mlx/i.test(name) ? 'Not in a format that runs here' : null)];
}

async function ollama() {
  const base = 'http://127.0.0.1:11434/api/', found = new Map();
  try {
    const { models } = await (await fetch(base + 'tags', { signal: AbortSignal.timeout(3000) })).json();
    for (const m of models) {
      const show = await (await fetch(base + 'show', { method: 'POST', body: JSON.stringify({ model: m.name }), signal: AbortSignal.timeout(5000) })).json();
      const file = show.modelfile?.match(/^FROM (\/.*)$/m)?.[1];
      const ok = m.details?.format === 'gguf' && file && size(file);
      const id = ok ? file : 'ollama:' + m.name, name = m.name.replace(/:latest$/, '');
      // Several Ollama names often share one file; show it once.
      if (found.has(id)) found.get(id).name += ', ' + name;
      else found.set(id, entry(name, 'Ollama', ok ? 'GGUF' : 'Ollama', id, ok ? size(file) : m.size, ok ? null : 'Only runs inside Ollama'));
    }
  } catch {}
  return [...found.values()];
}

export async function installed() {
  const out = [], hub = path.join(H, '.cache/huggingface/hub'), lm = path.join(H, '.lmstudio/models');
  for (const m of ls(hub).filter((d) => d.startsWith('models--'))) {
    const snaps = path.join(hub, m, 'snapshots'), name = m.split('--').slice(2).join('--');
    for (const s of ls(snaps)) out.push(...inspectFolder(path.join(snaps, s), name, 'Hugging Face'));
  }
  for (const org of ls(lm)) for (const m of ls(path.join(lm, org))) out.push(...inspectFolder(path.join(lm, org, m), m, 'LM Studio'));
  const own = path.join(HOME, 'models');
  for (const m of ls(own)) out.push(...inspectFolder(path.join(own, m), m, 'Patchling'));
  out.push(...(await ollama()));
  return out.sort((a, b) => !!a.problem - !!b.problem || a.sizeGB - b.sizeGB);
}
