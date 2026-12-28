import fs from 'node:fs';
import path from 'node:path';
import { pieces } from './pieces.js';

// The model writes one new function; everything else about the edit happens here. It never has to
// quote old text exactly, count lines, or find its place in a file.
const MOST = 60, ADDED = 40;

// `wide` gives the largest function around the line that can still be rewritten, for a fix that needs more than one place.
const WIDE = 90;
export function pieceAt(repo, file, line, wide = false) {
  let text; try { text = fs.readFileSync(path.join(repo, file), 'utf8'); } catch { return null; }
  const lines = text.split('\n'), at = Math.min(Math.max(1, line), lines.length);
  const all = pieces(text).filter((p) => p.def <= at && p.end >= at).sort((a, b) => (a.end - a.start) - (b.end - b.start)), big = wide && all.filter((p) => p.end - p.start < WIDE).at(-1), own = big || all[0];
  if (big || own && own.end - own.start < MOST) return { file, name: own.name, start: own.start, end: own.end, code: lines.slice(own.start - 1, own.end).join('\n') };
  // Outside a function, or in a huge one: the block around the line, up to the nearest blank lines.
  // Never past the end of the function it is in, or the start of the next one would be part of the piece.
  let a = at, b = at; const lo = own ? own.start : 1, hi = own ? own.end : lines.length;
  while (a > lo && at - a < 14 && lines[a - 2].trim()) a--;
  while (b < hi && b - at < 14 && lines[b].trim()) b++;
  // The model sees the long function around these lines too, and often sends all of it back. `whole` is where that goes.
  const whole = own && { file, name: own.name, start: own.def, end: own.end, code: lines.slice(own.def - 1, own.end).join('\n') };
  return { file, name: '', start: a, end: b, code: lines.slice(a - 1, b).join('\n'), ...(whole && { whole }) };
}
// The long function a piece was cut from, when the answer has all of it and not just the piece.
function wholeIn(code, long) {
  const lines = code.split('\n'), p = pieces(code).find((x) => x.name === long.name); if (!p) return '';
  const own = lines.slice(p.def - 1, p.end).join('\n');
  return whole(own, long.code) && p.end - p.def >= (long.end - long.start) * 0.6 ? own : '';
}

const indentOf = (code) => Math.min(...code.split('\n').filter((l) => l.trim()).map((l) => l.match(/^[ \t]*/)[0].length));
// A piece can start or stop in the middle of something, and models tend to leave such loose ends out, or a comment above
// a function. Those lines were never meant to go, so they are put back. Code that moved sideways as a whole goes back too.
function edges(code, old, cut) {
  let a = code.split('\n'); const o = old.split('\n'), t = (l) => (l || '').trim(), pad = (l) => l.match(/^[ \t]*/)[0].length;
  a = a.slice(a.findIndex(t)); while (a.length && !t(a.at(-1))) a.pop();
  const has = new Set(a.map(t)), lost = (ls) => { const real = ls.map(t).filter((l) => l.length > 3); return real.length > 0 && real.filter((l) => !has.has(l)).length >= real.length / 2; };
  const i = o.findIndex((l) => t(l) === t(a[0])), j = o.findLastIndex((l) => t(l) === t(a.at(-1)));
  if (i < 0) return code;
  const by = pad(a[0]) - pad(o[i]);
  if (by && j >= i && pad(a.at(-1)) - pad(o[j]) === by && (by < 0 || a.every((l) => !t(l) || pad(l) >= by))) a = a.map((l) => (!t(l) ? l : by > 0 ? l.slice(by) : o[i].slice(0, -by) + l));
  // Only where it is plain what is missing: next to a line that is there once, and with most of the piece in the answer.
  const once = (l) => t(l).length > 3 && o.filter((x) => t(x) === t(l)).length === 1, head = once(a[0]) ? o.slice(0, i) : [], tail = j >= i && once(a.at(-1)) ? o.slice(j + 1) : [];
  cut &&= head.length + tail.length < o.length / 2;
  if (lost(head) && (cut || head.every((l) => /^\s*($|\/\/|#|\*|\/\*|@\w)/.test(l)))) a = [...head, ...a];
  if (cut && lost(tail)) a = [...a, ...tail];
  return a.join('\n');
}
const count = (s, c) => s.split(c).length - 1;
const whole = (code, old) => ['{}', '()', '[]'].every(([a, b]) => count(code, a) - count(code, b) === count(old, a) - count(old, b));
// Only what went wrong in a test run: the lines about passing tests bury it.
export function failures(out, max = 1800) {
  const lines = out.split('\n').filter((l) => l.trim() && !/^\s*(✔|✓|√|ok \d|PASS\b|ℹ|# (tests|suites|pass|cancelled|skipped|todo|duration)|\S+ PASSED)/.test(l));
  const at = lines.findIndex((l) => /✖|✗|×|not ok|FAIL|Error|panic|assert/i.test(l));
  return lines.slice(Math.max(0, at)).join('\n').slice(0, max);
}
export const UNCHANGED = 'The code is unchanged.';
const CODE = /\.(m|c)?[jt]sx?$|\.(py|rb|go|rs|java|kt|swift|c|h|cc|cpp|cs|php)$/;
// Some answers mark the changed lines with + and -. Left in, the marks can still parse, as signs, and break the file.
function unmark(code, old) {
  const mark = /^[+-](?![+-]\s*\w+\s*[;)])/, lines = code.split('\n');
  if (!lines.some((l) => mark.test(l)) || old.split('\n').some((l) => mark.test(l))) return code;
  const had = new Set(old.split('\n').filter((l) => l.trim())), rest = lines.filter((l) => l.trim() && !mark.test(l));
  const spaced = rest.filter((l) => l[0] === ' ' && had.has(l.slice(1))).length > rest.filter((l) => had.has(l)).length;
  return lines.filter((l) => !/^-/.test(l) || !mark.test(l)).map((l) => (mark.test(l) || (spaced && l[0] === ' ') ? l.slice(1) : l)).join('\n');
}
// The code without comment lines and spacing: two pieces that are equal here do the same.
const bare = (code) => code.replace(/^\s*\/\*[^]*?\*\/\s*$/gm, '').split('\n').map((l) => l.trim()).filter((l) => l && !/^(\/\/|#(?!\[|include|define|if|el|end)|\* |\*\/|--\s)/.test(l)).join('\n');
// Reads "PROBLEM: / CHANGE: / code block". Returns { error } when it cannot be used as it is.
export function parseRewrite(answer, piece) {
  const blocks = [...answer.matchAll(/```[^\n]*\n([\s\S]*?)\n?```/g)].map((m) => m[1]);
  // A missing closing mark is forgiven when the code itself is whole.
  if (!blocks.length) {
    const open = answer.match(/```[^\n]*\n([\s\S]+)$/)?.[1];
    if (!open) return { error: 'There was no code block.' };
    if (!whole(open, piece.code)) return { error: 'The code stops before its end. Write the whole piece, up to its last line.' };
    blocks.push(open);
  }
  let code = blocks.sort((a, b) => b.length - a.length)[0].replace(/\s+$/, '');
  if (!code.trim()) return { error: 'The code block was empty.' };
  if (CODE.test(piece.file || '')) code = unmark(code, piece.code);
  const gap = /^\s*(\/\/|#|\/\*)?\s*(\.\.\.|…|(rest|remainder) of|(existing|same|remaining|other) (code|as before))/im;
  if (gap.test(code) && !gap.test(piece.code)) return { error: 'You left code out. Write every line in full.' };
  // All of a long function where a few lines were asked for: it replaces that function, so it is compared with that.
  const full = piece.whole && wholeIn(code, piece.whole); if (full) { code = full; piece = piece.whole; }
  // Small models often drop the indentation the code has in its file.
  const want = indentOf(piece.code), got = indentOf(code);
  const last = (c) => indentOf(c.split('\n').filter((l) => l.trim()).at(-1)), first = piece.code.split('\n').find((l) => l.trim());
  if (got < want && code.trim().includes('\n') && last(code) === last(piece.code)) code = first.match(/^\s*/)[0] + code.trimStart(); // only the first line lost it
  else if (got < want) { const pad = (piece.code.split('\n').find((l) => l.trim()) || '').slice(0, want - got); code = code.split('\n').map((l) => (l.trim() ? pad + l : l)).join('\n'); }
  code = edges(code, piece.code, !piece.name);
  if (code.split('\n').length > piece.code.split('\n').length + ADDED) return { error: `That is too much new code. Add at most ${ADDED} lines.` };
  if (/\bsumPrices\b/.test(code) && !/\bsumPrices\b/.test(piece.code)) return { error: 'That is the example. Write the code of the piece you were given.' };
  // An answer in words is not code, and one without the function's own name is some other code.
  if (piece.name && !new RegExp(`(^|[^\\w$])${piece.name.replace(/[^\w]/g, '\\$&')}(?![\\w$])`).test(code)) return { error: `Your code does not contain ${piece.name}. Write that piece again in full, with the fix in it.` };
  // Code that quietly disappears is the worst kind of mistake: tests often do not notice it.
  const old = piece.code.split('\n').map((l) => l.trim()).filter((l) => l.length > 3), kept = new Set(code.split('\n').map((l) => l.trim())), gone = old.filter((l) => !kept.has(l)).length;
  if (gone > 5 && gone > old.length * 0.35 && code.split('\n').length < piece.code.split('\n').length - 3) return { error: `You left out ${gone} lines of the piece. Write all of it, and change only what the fix needs.` };
  if (!piece.name && CODE.test(piece.file || '') && !whole(code, piece.code)) return { error: 'The brackets no longer match: something was left out or added. The piece starts and stops in the middle of the code, so write every line of it, also the first and the last, and change only what the fix needs.' };
  if (code.trim() === piece.code.trim()) return { error: UNCHANGED };
  if (bare(piece.code) && bare(code) === bare(piece.code) && CODE.test(piece.file || '')) return { error: 'Only comments or spacing changed, so the code still does the same. Change what it does.' };
  const say = (k) => answer.match(new RegExp(`^\\W*${k}\\W*:\\W*(.+)`, 'im'))?.[1].trim().slice(0, 600) || '';
  return { code, problem: say('PROBLEM'), change: say('CHANGE'), ...(full && { piece }) };
}
// Puts the new code in place. Returns a function that puts the old code back.
export function apply(repo, piece, code) {
  const p = path.join(repo, piece.file), before = fs.readFileSync(p, 'utf8'), lines = before.split('\n');
  lines.splice(piece.start - 1, piece.end - piece.start + 1, ...code.split('\n'));
  fs.writeFileSync(p, lines.join('\n'));
  return () => fs.writeFileSync(p, before);
}
// A quick check that the file still parses. Empty for languages without one to hand.
// Names the new code uses that exist nowhere: not in the file, not declared in the new code, not built in.
const BUILT_IN = new Set([...Object.getOwnPropertyNames(globalThis), ...'window document navigator location localStorage sessionStorage history screen alert confirm prompt require module exports __dirname __filename process Buffer global self chrome browser requestAnimationFrame cancelAnimationFrame getComputedStyle React jQuery HTMLElement Element Node Image Audio FileReader XMLHttpRequest MutationObserver ResizeObserver IntersectionObserver describe test it expect assert jest vi if for while switch return typeof function catch new await yield super this import async delete void throw in of instanceof else do case'.split(' ')]);
export function madeUp(file, code, fileText) {
  if (!/\.(m|c)?[jt]sx?$/.test(file)) return [];
  const plain = code.replace(/\/\*[^]*?\*\/|\/\/.*$/gm, '').replace(/(?<!\w)'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''").replace(/`(?:\\.|[^`\\])*`/g, (t) => (t.match(/\$\{([^}]*)\}/g) || []).join(' '));
  // Words that a page shows, such as "user-added (local)" or "item(s)", are not code.
  const shown = /\.[mc]?ts$/.test(file) ? plain : plain.replace(/((?:<\/|(?<![\w$])<)(?:[A-Za-z][\w.-]*)?(?:\s(?:[^<>]|=>)*?)?(?<!=)>)[^<>{}]*/g, '$1').replace(/\}[^<>{};=]*(?=<\/)/g, '}');
  const known = new Set(fileText.match(/[A-Za-z_$][\w$]*/g) || []), used = new Set([...shown.matchAll(/(?<![\w$.?])([A-Za-z_$][\w$]*)(?:\(|\s*\.(?=[\w$#])|\s*\?\.|\[)/g)].map((m) => m[1]));
  const declared = (n) => new RegExp(`\\b(const|let|var|function|class)\\s+(${n}\\b|[{\\[][^=;]*\\b${n}\\b)|\\(([^()]*[^\\w$.])?${n}\\b[^()]*\\)\\s*(=>|\\{)|\\b${n}\\s*=>|,\\s*${n}\\s*=[^=]`.replace(/\$(?=\\b)/g, '\\$')).test(plain);
  return [...used].filter((n) => !known.has(n) && !BUILT_IN.has(n) && !declared(n.replace(/\$/g, '\\$')));
}
const PARSE = `const p=require("path"),f=p.resolve(process.argv[1]),t=require("fs").readFileSync(f,"utf8"),x=p.extname(f).slice(1);
const get=(n)=>{try{return require("module").createRequire(f)(n)}catch{}},end=(l)=>{l.slice(0,3).forEach((e)=>console.error(e));process.exit(l.length?1:0)};
const ts=get("typescript");if(ts&&ts.transpileModule)end(ts.transpileModule(t,{fileName:f,reportDiagnostics:true,compilerOptions:{jsx:1,target:99}}).diagnostics.map((d)=>ts.flattenDiagnosticMessageText(d.messageText," ")+" at line "+(d.file.getLineAndCharacterOfPosition(d.start).line+1)));
const es=get("esbuild");if(es&&es.transformSync)try{es.transformSync(t,{loader:x.endsWith("x")?x:"ts",jsx:"preserve",logLevel:"silent"});end([])}catch(e){if(e.errors&&e.errors.length)end(e.errors.map((m)=>m.text+" at line "+(m.location?m.location.line:"?")))}
const b=get("@babel/parser");if(b)try{b.parse(t,{sourceType:"module",plugins:[...(x.endsWith("x")?["jsx"]:[]),...(x==="jsx"?[]:["typescript"]),"decorators-legacy"]})}catch(e){end([e.message])}`;
export const syntaxCheck = (file) => {
  const f = `'${file.replace(/'/g, "'\\''")}'`;
  return /\.(m|c)?js$/.test(file) ? `node --check ${f}`
    // TypeScript and JSX are parsed with what the project has: its compiler, or another parser, since TypeScript 7 has none to call.
    : /\.([mc]?ts|tsx|jsx)$/.test(file) ? `node -e '${PARSE}' ${f}` : /\.py$/.test(file) ? `python3 -c 'import ast,sys; ast.parse(open(sys.argv[1]).read())' ${f}` : /\.rb$/.test(file) ? `ruby -c ${f}` : '';
};
// What changed, as a few lines the app can colour: "Changed file:line", then - and + lines.
export function changeText(file, line, before, after) {
  const a = before.split('\n'), b = after.split('\n'); let s = 0, e = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  while (e < a.length - s && e < b.length - s && a.at(-1 - e) === b.at(-1 - e)) e++;
  const near = (l, x) => l.map((t) => `${x}${t}`);
  return [`Changed ${file}:${line + s}`, ...near(a.slice(Math.max(0, s - 2), s), ' '), ...near(a.slice(s, a.length - e), '-'), ...near(b.slice(s, b.length - e), '+'), ...near(a.slice(a.length - e, a.length - e + 2), ' ')].join('\n');
}
