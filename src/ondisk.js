import fs from 'node:fs';
import path from 'node:path';

// Some models carry a very large table that is only looked up, a few rows for each word (Qwen4: 11 GB and more). It comes
// as a file of its own and can stay on the disk, so it does not count as memory.
const TABLE = 'per_layer_token_embd.weight', known = new Map();
export function partsOf(model) {
  const m = path.basename(model).match(/^(.*)-00001-of-(\d{5})\.gguf$/); if (!m) return [model];
  return Array.from({ length: +m[2] }, (_, i) => path.join(path.dirname(model), `${m[1]}-${String(i + 1).padStart(5, '0')}-of-${m[2]}.gguf`));
}
// Whether this file holds that table and nothing else. Its few settings and names stand at the very start.
export function isTable(file) {
  try {
    const s = fs.statSync(file), key = `${file} ${s.size} ${s.mtimeMs}`; if (known.has(key)) return known.get(key);
    const b = Buffer.alloc(65536), f = fs.openSync(file, 'r'); let n; try { n = fs.readSync(f, b, 0, b.length, 0); } finally { fs.closeSync(f); }
    const yes = n > 24 && b.toString('latin1', 0, 4) === 'GGUF' && b.readBigUInt64LE(8) === 1n && b.subarray(0, n).includes(TABLE); known.set(key, yes); return yes;
  } catch { return false; }
}
export const tableOf = (model) => { const all = partsOf(model); return all.length > 1 ? all.slice(1).find(isTable) || '' : ''; };
// Some can also guess their own next words, which made Qwen4 write 30 tokens a second instead of 24, for half a GB more.
function guesses(model) {
  const b = Buffer.alloc(65536), key = 'nextn_predict_layers'; try { const f = fs.openSync(model, 'r'); try { fs.readSync(f, b, 0, b.length, 0); } finally { fs.closeSync(f); } const at = b.indexOf(key); return at > 0 && b.readUInt32LE(at + key.length) === 4 && b.readUInt32LE(at + key.length + 4) > 0; } catch { return false; }
}
// Whether it does that here, without a helper.
export const byItself = (model) => !!tableOf(model) && guesses(model);
// Rows are read when they are needed. Only a file that is mapped can be read that way.
export const diskArgs = (model, helper = false) => (tableOf(model) ? ['-lm', 'mmap', '-lzm', 'on', '-ot', 'per_layer_token_embd=CPU', ...(!helper && guesses(model) ? ['--spec-type', 'draft-mtp', '--spec-draft-n-max', '2'] : [])] : null);
