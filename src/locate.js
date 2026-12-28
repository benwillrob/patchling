import fs from 'node:fs';
import path from 'node:path';

// Guesses where a bug lives before the model reads anything, so it opens the right file first.
// Plain word matching over the whole repo: no model, no network, well under a second for most repos.

export const CODE = /\.(m?[jt]sx?|cjs|cts|mts|py|rb|go|rs|java|kt|kts|swift|m|mm|c|h|cc|cpp|hpp|cs|php|vue|svelte|astro|scala|ex|exs|erl|clj|lua|dart|sh|bash|zsh|sql|r|jl|hs|ml|css|scss|less|html|erb|hbs|graphql|proto|tf|ya?ml|toml|json)$/i;
export const SKIP = /(^|\/)(node_modules|vendor|third_party|dist|build|out|coverage|\.next|Pods|__snapshots__)\/|\.min\.|(^|\/)(package-lock|npm-shrinkwrap|composer)\b.*\.(json|lock)$|\.(lock|map|snap)$|pnpm-lock/i;
export const TEST = /(^|\/)(tests?|specs?|__tests__|fixtures?|e2e|examples?|docs?)\/|[._-](test|spec)\.|(^|\/)test_/i;
const CONFIG = /\.(json|ya?ml|toml|html|css|scss|less)$/i;
const STOP = new Set('the a an and or but if then else when while for to of in on at by with from as is are was were be been it its this that these those not no do does did can could should would will may i we you my your our they he she there here what which who how why so than too very just also into out up down over after before more most some any all each other only same use used using get got make made want need like one two new old issue bug fix fixe error problem please thanks expected actual behavior behaviour steps reproduce version work working doesn don isn cause causing happen see seem try run add return const let var function def class import export self true false null none string int number value name type data file code app http https com www github'.split(' '));

// People describe symptoms, code describes mechanisms. These bridge the two.
const HINTS = [
  [/\b(cpu|gpu|thermal|throttl\w*|overheat\w*|heat|hot|battery|fans?|resource usage|lag\w*|slow\w*|performance|freez\w*|hang\w*|stutter\w*)\b/i, 'requestanimationframe setinterval settimeout interval poll loop tick animate animation frame render worker thread throttle debounce sleep fps observer'],
  [/\b(memory leak|leak\w*|out of memory|oom)\b/i, 'removeeventlistener addeventlistener clearinterval dispose cleanup cache unsubscribe listener close free'],
  [/\b(log ?in|log ?out|sign ?in|sign ?out|session expire\w*|unauthori[sz]ed|401|403)\b/i, 'auth token session cookie login logout credential permission middleware'],
  [/\b(time ?zone|wrong (date|day|time)|daylight)\b/i, 'timezone utc offset date gettime format locale'],
  [/\b(race|sometimes|intermittent\w*|flaky|occasionally)\b/i, 'async await lock mutex promise concurrent queue'],
  [/\b(dark mode|light mode|theme)\b/i, 'theme dark scheme color prefers'],
  [/\b(offline|time ?out|connection|network)\b/i, 'fetch request retry timeout socket connect abort'],
];

const stem = (w) => w.length > 5 ? w.replace(/(ations?|ings?|ed|es|s)$/, '') : w.length > 3 ? w.replace(/s$/, '') : w;
export function words(text) {
  const out = [];
  for (const id of text.match(/[A-Za-z][A-Za-z0-9]*/g) || []) {
    const parts = id.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().split(' ');
    for (const p of parts) if (p.length > 1 && !STOP.has(p)) out.push(stem(p));
    if (parts.length > 1) out.push(id.toLowerCase());
  }
  return out;
}

export function query(title, body = '', extra = []) {
  const q = new Map(), add = (list, weight) => { for (const w of list) q.set(w, Math.max(q.get(w) || 0, weight)); };
  body = body.replace(/<!--[\s\S]*?-->/g, '').slice(0, 8000);
  add(words(body), 1); add(words(title), 2);
  // Names written as code are the strongest clue.
  const all = `${title}\n${body}`, names = [...all.matchAll(/`([^`\n]{2,80})`|\b(\w+(?:[._]\w+)+|\w*[a-z][A-Z]\w*)\b/g)].map((m) => m[1] || m[2]);
  add(names.flatMap(words), 3); add(names.map((n) => n.toLowerCase().replace(/\W+$/, '')).filter((n) => /^\w+$/.test(n)), 4);
  add(extra.flatMap(words), 1.5); // the model's guess at what the code calls it
  for (const [when, terms] of HINTS) if (when.test(all)) add(terms.split(' ').map(stem).filter((w) => !q.has(w)), 0.8);
  const paths = [...all.matchAll(/[\w@./-]+\.[A-Za-z]{1,6}(?::(\d+))?/g)].map((m) => ({ file: m[0].replace(/:\d+$/, '').replace(/^\.?\//, ''), line: +m[1] || 0 }));
  return { q, paths };
}

export function locate(repo, files, title, body, { top = 6, extra = [] } = {}) {
  const { q, paths } = query(title, body, extra), docs = [], df = new Map();
  let bytes = 0;
  for (const f of files) {
    if (!CODE.test(f) || SKIP.test(f) || docs.length >= 8000 || bytes > 80e6) continue;
    let text; try { const s = fs.lstatSync(path.join(repo, f)); if (!s.isFile() || s.size > 400000) continue; text = fs.readFileSync(path.join(repo, f), 'utf8'); } catch { continue; }
    bytes += text.length;
    const tf = new Map(); let n = 0;
    // A slice at a time, so one big file does not make one big list.
    for (let i = 0; i < text.length; i += 32000) for (const w of words(text.slice(i, i + 32000))) { n++; if (q.has(w)) tf.set(w, (tf.get(w) || 0) + 1); }
    const name = new Set(words(f));
    for (const w of new Set([...tf.keys(), ...[...name].filter((w) => q.has(w))])) df.set(w, (df.get(w) || 0) + 1);
    docs.push({ f, tf, n, name }); // the text itself is let go here, so memory stays flat
  }
  if (!docs.length || !q.size) return [];
  const mean = docs.reduce((s, d) => s + d.n, 0) / docs.length, idf = (w) => Math.log(1 + (docs.length - (df.get(w) || 0) + 0.5) / ((df.get(w) || 0) + 0.5));
  for (const d of docs) {
    d.score = 0;
    for (const [w, c] of d.tf) d.score += q.get(w) * idf(w) * (c * 2.2) / (c + 1.2 * (0.35 + 0.65 * d.n / mean));
    for (const w of d.name) if (q.has(w)) d.score += q.get(w) * idf(w) * 1.5;
    if (TEST.test(d.f)) d.score *= 0.35; else if (CONFIG.test(d.f)) d.score *= 0.5;
    const hit = paths.find((p) => d.f === p.file || d.f.endsWith('/' + p.file) || p.file.endsWith('/' + d.f));
    if (hit) { d.score = d.score * 2 + 40; d.line = hit.line; }
  }
  return docs.filter((d) => d.score > 0).sort((a, b) => b.score - a.score).slice(0, top).map((d) => { const lines = fs.readFileSync(path.join(repo, d.f), 'utf8').split('\n'); return { file: d.f, score: d.score, lines: lines.length, spots: spots(lines, d.line, q, idf) }; });
}

// The parts of a file that match best, so the model can open it at the right line.
const DEF = /^\s*(export\s|public\s|private\s|static\s|async\s)*(function|class|def|func|fn|struct|interface|type|impl|module)\b|^\s*(export\s+)?(const|let|var)\s+\w+\s*=\s*(async\s*)?(\(|function)|^\s*(async\s+)?(?!if|for|while|switch|catch|return)[\w$]+\s*\([^)]*\)\s*\{/;
function spots(lines, wanted, q, idf, size = 40) {
  const found = [];
  for (let at = 0; at < lines.length; at += size / 2) {
    const seen = new Set(words(lines.slice(at, at + size).join('\n').slice(0, 6000)));
    let s = 0; for (const w of seen) if (q.has(w)) s += q.get(w) * idf(w);
    if (wanted && wanted - 1 >= at && wanted - 1 < at + size) s += 100;
    if (s) found.push({ at, s });
  }
  const out = [];
  for (const x of found.sort((a, b) => b.s - a.s)) {
    if (out.length === 3) break;
    if (out.some((o) => Math.abs(o.at - x.at) < size)) continue;
    // Name the spot after the definition it is in, or the first one it contains.
    let i = x.at; while (i >= 0 && x.at - i < 60 && !DEF.test(lines[i])) i--;
    if (i < 0 || !DEF.test(lines[i])) i = lines.findIndex((l, k) => k >= x.at && k < x.at + size && DEF.test(l));
    out.push({ at: x.at, line: x.at + 1, near: i >= 0 ? lines[i].trim().replace(/\s*\{?\s*$/, '').slice(0, 70) : '' });
  }
  return out.map(({ line, near }) => ({ line, near }));
}

export const describe = (hits) => hits.map((h, i) => `${i + 1}. ${h.file} (${h.lines} lines)${h.spots.length ? ': ' + h.spots.map((s) => `line ${s.line}${s.near ? ` in "${s.near}"` : ''}`).join('; ') : ''}`).join('\n');
