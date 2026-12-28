import fs from 'node:fs';
import path from 'node:path';
import { CODE, SKIP, TEST, query, words } from './locate.js';

// Cuts code into functions, so the model is sent the one that matters and what touches it, not the file.
// It goes by indentation, which works for any tidy code without a parser for each language.
const NAMED = [
  /^\s*(?:export\s+|default\s+|public\s+|private\s+|protected\s+|internal\s+|static\s+|final\s+|override\s+|async\s+|pub(?:\([^)]*\))?\s+|@\w+\s+)*(?:function\s*\*?|class|def|func|fn|struct|interface|impl|module|enum|trait|extension|protocol)\s+(?:\([^)]*\)\s*)?([\w$.?!]+)/,
  /^\s*(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[\w$]+\s*=>|\($)/,
  /^\s*(?:static\s+|async\s+|get\s+|set\s+|\*\s*)*([\w$#]+)\s*\([^;]*\)\s*(?::\s*[^{]+)?\{\s*$/,
  /^\s*([\w$]+)\s*:\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>)/,
  /^\s*(?:[\w<>[\],.?*&:]+\s+)+([\w~]+)\s*\([^;=]*\)\s*(?:const\s*)?(?:throws\s+[\w., ]+)?\{?\s*$/,
];
const NOT = new Set('if for while switch catch return else do try with elif except finally new throw await yield case when match guard defer synchronized using lock'.split(' '));
const indent = (l) => l.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length;
const CLOSER = /^\s*([)\]}]|end\b)/, OPENS = /([{([:]|=>)\s*(\/\/.*|#.*)?$/;

function nameOf(line) {
  if (line.length > 400 || /^\s*(\/\/|#(?!\w+\s*\()|\*|\/\*)/.test(line)) return '';
  for (const r of NAMED) { const n = line.match(r)?.[1]; if (n && !NOT.has(n) && !NOT.has(line.trim().split(/[\s(]/)[0])) return n; }
  return '';
}
// The last line of the block that starts at `i`.
function endOf(lines, i) {
  const base = indent(lines[i]); let last = i;
  if (/\{.*\}[;,)]*\s*$/.test(lines[i])) return i;
  for (let k = i + 1; k < lines.length; k++) {
    if (!lines[k].trim()) continue;
    const at = indent(lines[k]);
    if (at < base) return last;
    if (at === base) {
      if (CLOSER.test(lines[k])) { if (OPENS.test(lines[k])) { last = k; continue; } return k; }
      if (/^\s*\{\s*$/.test(lines[k])) { last = k; continue; } // a brace on its own line
      return last;
    }
    last = k;
  }
  return last;
}
export function pieces(text) {
  const lines = text.split('\n'), out = [];
  for (let i = 0; i < lines.length; i++) {
    const name = nameOf(lines[i]); if (!name) continue;
    let start = i; while (start > 0 && /^\s*(\/\/|#|\*|\/\*|@\w)/.test(lines[start - 1]) && i - start < 8) start--;
    out.push({ name: name.split('.').at(-1), start: start + 1, def: i + 1, end: endOf(lines, i) + 1 });
  }
  return out;
}

const LONG = 90; // lines: anything bigger is shown around the line that matters
const number = (lines, a, b) => lines.slice(a - 1, b).map((l, i) => `${a + i}\t${l.slice(0, 300)}`).join('\n');
const section = (file, lines, a, b, note) => `== ${file}:${a}-${b} ${note}\n${number(lines, a, b)}`;
const escape = (w) => w.replace(/[$]/g, '\\$&');
const calls = (body) => new Set([...body.matchAll(/([\w$]+)\s*\(/g)].map((m) => m[1]).filter((n) => !NOT.has(n) && n.length > 2));

function load(repo, file, cache) {
  if (!cache.has(file)) {
    let v = null; try { const p = path.join(repo, file), s = fs.lstatSync(p); if (s.isFile() && s.size <= 400000) { const text = fs.readFileSync(p, 'utf8'); v = { text, lines: text.split('\n') }; } } catch {}
    cache.set(file, v);
  }
  const v = cache.get(file); if (v && !v.pieces) v.pieces = pieces(v.text);
  return v;
}
// The smallest named piece around a line, or the lines beside it when it is in none, or in a huge one.
function around(src, line) {
  line = Math.min(Math.max(1, line), src.lines.length);
  const own = src.pieces.filter((p) => p.start <= line && p.end >= line).sort((a, b) => (a.end - a.start) - (b.end - b.start))[0];
  if (own && own.end - own.start < LONG) return { ...own, note: `${own.name} (complete)` };
  const from = Math.max(own?.start || 1, line - 12), to = Math.min(own?.end || src.lines.length, line + 20);
  return { name: own?.name, start: from, end: to, note: own ? `part of ${own.name}, which is lines ${own.start}-${own.end}` : 'outside any function' };
}

// Code that belongs to no small function: the body of a big component or class between the functions in it, its
// markup, and settings at the top of a file. Without these a bug in there could never be chosen.
const holds = (src, p) => p.end - p.start > 25 && src.pieces.some((o) => o !== p && o.start > p.start && o.end <= p.end);
const PLAIN = /^\s*($|import\b|from\b|export \* |\/\/|#|\*|\/\*|[)}\]];?\s*$|package\b|use(d)? )/; // imports and comments alone are never the bug
function loose(src) {
  const own = new Array(src.lines.length + 2).fill(false), out = []; let a = 0;
  for (const p of src.pieces) if (p.end - p.start < LONG && !holds(src, p)) own.fill(true, p.start, p.end + 1);
  const close = (b) => { if (a && b > a && !src.lines.slice(a - 1, b - 1).every((l) => PLAIN.test(l))) out.push({ name: '', start: a, def: a, end: b - 1, loose: true }); a = 0; };
  for (let i = 1; i <= src.lines.length; i++) {
    if (own[i]) { close(i); continue; }
    if (!src.lines[i - 1].trim() && (!a || i - a > 5)) { close(i); continue; } // blank lines part them, unless that leaves crumbs
    if (a && i - a >= 20) close(i);
    if (!a) a = i;
  }
  close(src.lines.length + 1);
  return out;
}
// Words the report quotes exactly: names, messages, labels. A line that has one of them says more than any other match.
export function quoted(text) {
  const out = new Set();
  for (const m of text.replace(/```[^]*?```/g, ' ').matchAll(/`([^`\n]{3,80})`|"([^"\n]{4,80})"|“([^”\n]{4,80})”|„([^“”\n]{4,80})[“”]|\b([a-z]+[A-Z]\w*|[A-Z][a-z]+[A-Z]\w*|[a-z]+_\w+)\b/g)) {
    const w = (m[1] || m[2] || m[3] || m[4] || m[5]).trim().replace(/\(.*\)$|[.,;:]+$/g, '');
    if (w.length > 2 && !/^[\w./-]+\.\w{1,5}$/.test(w)) { out.add(w); if (/^[\w$]+(\.[\w$]+)+$/.test(w)) out.add(w.split('.').at(-1)); }
  }
  return [...out].slice(0, 40);
}

const SAID = 2;
// The functions in these files that best match the issue, best first.
// `hits` come from locate(): a function in a file that matches well counts for more.
// `deep` opens long functions at the line that matches best, and not at their first line.
export function rank(repo, hits, title, body, extra = [], top = 24, deep = false) {
  const { q, paths } = query(title, body, extra), cache = new Map(), docs = [], df = new Map(), best = Math.max(1, ...hits.map((h) => h.score || 0)), said = quoted(`${title}\n${body}`);
  for (const { file: f, score = 0 } of hits) {
    const src = CODE.test(f) ? load(repo, f, cache) : null; if (!src) continue;
    for (const p of [...src.pieces, ...loose(src)]) {
      // A class or module holding other functions is judged by those functions, and by what lies between them.
      if (!p.loose && holds(src, p)) continue;
      const text = src.lines.slice(p.start - 1, p.end).filter((l) => !p.loose || !PLAIN.test(l) || /^\s*(\/\/|#|\*|\/\*)/.test(l)).join('\n').slice(0, 12000), list = words(text), tf = new Map(), name = new Set(words(p.name));
      for (const w of list) if (q.has(w)) tf.set(w, (tf.get(w) || 0) + 1);
      for (const w of tf.keys()) df.set(w, (df.get(w) || 0) + 1);
      docs.push({ file: f, weight: 0.3 + 0.7 * score / best, line: p.def, p, tf, n: list.length, name, said: said.filter((w) => text.includes(w)), lines: src.lines });
    }
  }
  const mean = docs.reduce((s, d) => s + d.n, 0) / (docs.length || 1), idf = (w) => Math.log(1 + (docs.length - (df.get(w) || 0) + 0.5) / ((df.get(w) || 0) + 0.5));
  for (const d of docs) {
    d.score = 0;
    for (const [w, c] of d.tf) d.score += q.get(w) * idf(w) * (c * 2.2) / (c + 1.2 * (0.5 + 0.5 * d.n / mean)) * (d.name.has(w) ? 1.6 : 1);
    // The fewer places have what the report quotes, the more it means.
    for (const w of d.said) { const n = docs.filter((o) => o.said.includes(w)).length; d.score += SAID * Math.log(1 + docs.length / n) * (d.p.name === w ? 1.5 : 1); }
    d.score *= d.weight;
    // Between functions there is no name to open it at, so it opens at the line that matches best.
    if (d.p.loose || (deep && d.p.end - d.p.start >= 60)) { let top = 0; for (let i = d.p.start; i <= d.p.end; i++) { const l = d.lines[i - 1], v = PLAIN.test(l) ? 0 : words(l).reduce((t, w) => t + (q.get(w) || 0), 0) + 6 * d.said.filter((w) => l.includes(w)).length; if (v > top) { top = v; d.line = i; } } }
    if (paths.some((x) => x.line >= d.p.start && x.line <= d.p.end && (d.file === x.file || d.file.endsWith('/' + x.file) || x.file.endsWith('/' + d.file)))) d.score += 100;
  }
  return docs.filter((d) => d.score > 0).sort((a, b) => b.score - a.score).slice(0, top).map(({ file, line, score }) => ({ file, line, score }));
}

// Short, numbered pieces of code for a multiple choice question. `spots` are {file, line, note}, best first.
export function choices(repo, spots, { most = 8, skip = () => false, max = 9000 } = {}) {
  const cache = new Map(), out = []; let left = max;
  for (const s of spots) {
    if (out.length === most) break;
    const src = CODE.test(s.file) ? load(repo, s.file, cache) : null; if (!src || out.some((o) => o.file === s.file && o.start <= s.line && o.end >= s.line)) continue;
    const p = around(src, s.line), key = `${s.file}:${p.start}`; if (skip(key)) continue;
    // Long functions are cut to the lines around the spot, to keep the question short.
    let a = p.start, b = p.end; if (b - a > 24) { a = Math.max(a, s.line - 8); b = Math.min(b, a + 24); }
    const code = src.lines.slice(a - 1, b).map((l) => l.slice(0, 160)).join('\n'), text = `${out.length + 1}. ${s.file}:${s.line}${p.name ? ` in ${p.name}` : ''}${s.note ? ` (${s.note})` : ''}\n${code}`;
    if (text.length > left) continue;
    left -= text.length; out.push({ file: s.file, line: s.line, name: p.name || '', start: p.start, end: p.end, key, text });
  }
  return out;
}

// One function (by name, or the one at a line), what it calls in the same file, and who calls it.
export function show(repo, files, { path: file, line, name }, { max = 9000, related = true } = {}) {
  const cache = new Map(), code = files.filter((f) => CODE.test(f) && !SKIP.test(f));
  let spot = null, src = file ? load(repo, file, cache) : null;
  if (file && !src) throw new Error(`${file} is not a file that can be shown.`);
  if (name) {
    name = String(name).replace(/\(.*$/, '').split('.').at(-1).trim();
    for (const f of file ? [file, ...code.filter((x) => x !== file)] : code) {
      const v = load(repo, f, cache), p = v?.pieces.find((x) => x.name === name); if (!p) continue;
      file = f; src = v; line = p.def; spot = p.end - p.start < LONG ? { ...p, note: `${p.name} (complete)` } : { name: p.name, start: p.start, end: p.start + LONG - 1, note: `start of ${p.name}, which is lines ${p.start}-${p.end}` }; break;
    }
    if (!spot) throw new Error(`No function called ${name}. Use search to find where it is.`);
  }
  if (!src) throw new Error('Give a function name, or a path and line.');
  spot ||= around(src, +line || 1);
  const out = [section(file, src.lines, spot.start, spot.end, spot.note)], body = src.lines.slice(spot.start - 1, spot.end).join('\n');
  let left = max - out[0].length;
  const add = (s) => { if (s.length > left) return false; out.push(s); left -= s.length; return true; };
  if (related) {
    const used = calls(body), more = [];
    for (const p of src.pieces) if (used.has(p.name) && (p.start > spot.end || p.end < spot.start)) {
      if (p.end - p.start < 45 && more.length < 6 && add(section(file, src.lines, p.start, p.end, `${p.name}, used above`))) more.push(p.name);
    }
    if (spot.name && spot.name.length > 2) {
      const call = new RegExp(`(^|[^\\w$])${escape(spot.name)}\\s*\\(`), found = [];
      for (const f of [file, ...code.filter((x) => x !== file && !TEST.test(x))]) {
        const v = f === file ? src : cache.get(f) || (() => { const p = path.join(repo, f); try { if (fs.lstatSync(p).size > 400000) return null; const text = fs.readFileSync(p, 'utf8'); return text.includes(spot.name) ? { lines: text.split('\n') } : null; } catch { return null; } })();
        v?.lines.forEach((l, i) => { if (found.length < 8 && call.test(l) && !(f === file && i + 1 >= spot.start && i + 1 <= spot.end) && nameOf(l) !== spot.name) found.push(`${f}:${i + 1}: ${l.trim().slice(0, 140)}`); });
        if (found.length >= 8) break;
      }
      if (found.length) add(`Called from:\n${found.join('\n')}`);
    }
    const rest = [...new Set(src.pieces.map((p) => `${p.name}:${p.def}`))];
    if (rest.length > 1) { let s = 'Functions in this file: '; for (const r of rest) { if (s.length + r.length > Math.min(700, left)) { s += '...'; break; } s += r + ' '; } add(s.trim()); }
  }
  return out.join('\n\n');
}
