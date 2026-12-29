import fs from 'node:fs';
import path from 'node:path';
import { CODE, SKIP, TEST, words } from '../locate.js';

// A short map of a project: its most used functions with their first line, so the model knows where things are without
// opening files. What counts as important follows an idea from Aider: code that much other code uses, seen from the
// files and words the question is about.
const NOT = new Set('if for while switch catch return function else do try new await typeof sizeof elif except with match guard defer super constructor'.split(' '));
const DEFS = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)\s*[(<]/,
  /^\s*(?:export\s+)?(?:default\s+)?(?:(?:public|private|internal|protected|open|final|abstract|sealed|static|data|declare|pub(?:\([\w\s:]+\))?|@\w+)\s+)*(?:class|interface|struct|enum|trait|protocol|extension|actor|module|record|object|type)\s+([A-Za-z_]\w*)/,
  /^\s*(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[\w$]+\s*=>)/,
  /^\s*(?:async\s+)?def\s+(?:self\.)?([\w]+[?!]?)/, /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*[(<[]/,
  /^\s*(?:(?:public|private|internal|protected|open|final|override|static|mutating|suspend|inline|pub(?:\([\w\s:]+\))?|async|unsafe|const|@\w+)\s+)*(?:func|fun|fn)\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)/,
  /^\s+(?:(?:public|private|protected|static|async|get|set|readonly|override)\s+)*([A-Za-z_$][\w$]*)\s*\([^;]*\)\s*(?::\s*[^{;]+)?\{\s*$/,
  /^(?:[A-Za-z_][\w:<>,*&\s]*\s[*&]?)([A-Za-z_]\w*)\s*\([^;]*\)\s*(?:const\s*)?\{?\s*$/, /^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+&?(\w+)/,
];
const family = (f) => { const e = path.extname(f).toLowerCase(); return /^\.([mc]?[jt]sx?|vue|svelte|astro)$/.test(e) ? 'js' : /^\.(c|h|cc|cpp|hpp|m|mm)$/.test(e) ? 'c' : /^\.(java|kts?|scala)$/.test(e) ? 'java' : e; };
const cache = new Map();
function scan(file) {
  let st; try { st = fs.statSync(file); } catch { return null; } if (!st.isFile() || st.size > 300000) return null;
  const old = cache.get(file); if (old?.at === st.mtimeMs) return old;
  const text = fs.readFileSync(file, 'utf8'), defs = [], uses = new Map(); if (text.includes('\0')) return null;
  const kind = family(file), shared = new Set([...text.matchAll(/(?:export\s*\{|module\.exports\s*=\s*\{)([^}]*)\}/g)].flatMap((m) => m[1].match(/[\w$]+/g) || []));
  text.split('\n').forEach((l, i) => {
    if (l.length > 1500 || /^\s*(\/\/|#|\*)/.test(l)) return;
    DEFS.some((re, at) => {
      const n = l.match(re)?.[1]; if (!n || NOT.has(n)) return false;
      // Inside a function it is of no use to other code. In JavaScript the same goes for what is not exported.
      const method = /^\s/.test(l) && (at === 6 || kind !== 'js'); if (/^\s/.test(l) && !method) return true;
      const open = kind !== 'js' || method || /^export\b/.test(l) || shared.has(n) || /\bexports\.\w+\s*=/.test(l) || !/\b(export|require|import)\b/.test(text);
      const short = l.trim().replace(/(=>)\s*\S.*$/, '$1').replace(/(\)[^(){]*?)\s*\{.*$/, '$1').replace(/\s*[{:]\s*$/, '');
      defs.push({ name: n, line: i + 1, method, open, text: short.length > 120 ? short.slice(0, 118) + ' …' : short }); return true;
    });
  });
  for (const [, dot, w] of text.matchAll(/(\.\s*)?(?<![\w$])([A-Za-z_$][\w$]{2,})/g)) { const u = uses.get(w) || [0, 0]; u[dot ? 1 : 0]++; uses.set(w, u); }
  const r = { at: st.mtimeMs, defs, uses }; cache.set(file, r); if (cache.size > 6000) cache.delete(cache.keys().next().value); return r;
}
export function map(repo, files, { about = '', focus = [], max = 4000 } = {}) {
  const code = files.filter((f) => CODE.test(f) && !SKIP.test(f)).slice(0, 3000), seen = code.map((f) => ({ f, ...scan(path.join(repo, f)) })).filter((x) => x.defs), N = seen.length; if (!N) return '';
  const where = new Map(); seen.forEach((x, i) => { for (const d of x.defs) { if (!d.open) continue; if (!where.has(d.name)) where.set(d.name, new Map()); where.get(d.name).set(i, d.method); } });
  const asked = new Set(words(about).filter((w) => w.length > 3)), known = new Map();
  // How much of a name the question mentions, from 0 to 1.
  const hit = (name) => { if (!known.has(name)) { const w = words(name.replace(/[_$]/g, ' ')); known.set(name, w.length ? w.filter((x) => asked.has(x)).length / w.length : 0); } return known.get(name); };
  // Every use of a name points from the file that uses it to the files that define it.
  const out = seen.map(() => []); seen.forEach((x, i) => { for (const [w, [plain, dotted]] of x.uses) { const to = [...(where.get(w) || [])].filter(([t, method]) => t !== i && family(seen[t].f) === family(x.f) && (method ? dotted || plain : plain)).map(([t]) => t); if (!to.length || to.length > 6) continue; const weight = Math.sqrt(plain + dotted) * (w.length > 7 ? 2 : 1) * (1 + 4 * hit(w)) * (TEST.test(x.f) ? 0.3 : 1) / to.length; for (const t of to) out[i].push([t, w, weight]); } });
  const start = seen.map((x) => (focus.includes(x.f) ? 20 : 0) + ([...asked].some((w) => w.length > 3 && x.f.toLowerCase().includes(w)) ? 5 : 0) + (TEST.test(x.f) ? 0.1 : 1)), all = start.reduce((a, b) => a + b, 0), base = start.map((s) => s / all);
  let rank = base; for (let k = 0; k < 15; k++) { const next = base.map((b) => b * 0.15); out.forEach((edges, i) => { const sum = edges.reduce((n, e) => n + e[2], 0); if (!sum) { base.forEach((b, j) => { next[j] += rank[i] * b * 0.85; }); return; } for (const [t, , w] of edges) next[t] += 0.85 * rank[i] * w / sum; }); rank = next; }
  const score = new Map(); out.forEach((edges, i) => { const sum = edges.reduce((n, e) => n + e[2], 0); for (const [t, name, w] of edges) { const k = `${t} ${name}`; score.set(k, (score.get(k) || 0) + rank[i] * w / sum); } });
  const list = seen.flatMap((x, i) => x.defs.map((d) => ({ i, d, s: ((score.get(`${i} ${d.name}`) || 0) + rank[i] * (d.open ? 0.02 : 0.004)) * (1 + 3 * hit(d.name)) * (TEST.test(x.f) ? 0.2 : 1), h: hit(d.name) * (TEST.test(x.f) ? 0.2 : 1) }))); const best = Math.max(...list.map((x) => x.s), 0);
  // Something the question names belongs in the map even when little else uses it.
  for (const x of list) x.s += x.h * best * 1.2; list.sort((a, b) => b.s - a.s);
  const chosen = new Map(); let size = 0; for (const { i, d } of list) { const add = d.text.length + 8 + (chosen.has(i) ? 0 : seen[i].f.length + 2); if (size + add > max) continue; size += add; if (!chosen.has(i)) chosen.set(i, []); chosen.get(i).push(d); if (size > max * 0.95) break; }
  return [...chosen].map(([i, defs]) => `${seen[i].f}\n${[...new Map(defs.map((d) => [d.line, d])).values()].sort((a, b) => a.line - b.line).map((d) => `  ${d.line}: ${d.text}`).join('\n')}`).join('\n');
}
