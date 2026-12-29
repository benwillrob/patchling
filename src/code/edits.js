import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { place, realFile, safePath } from '../tools.js';
import { changeText } from '../rewrite.js';

// Changes to files. Each one is worked out first, so it can be shown before anything is written, and can be undone after.
export const mark = (text) => (text === null ? '' : crypto.createHash('sha256').update(text).digest('hex').slice(0, 16));
const GAPS = /(\.\.\.|…)\s*(the )?(rest|existing|remaining|other|same)\b|\b(rest|remainder) of (the |your |this )?(code|file|function|class|content|methods?)\b[^\n]{0,30}(unchanged|same|here|as before|remains|stays)|\b(existing|previous|other) (code|content|methods?|functions?)\b[^\n]{0,12}(unchanged|here|remains|stays|\.\.\.)/i;

// Curly quotes, long dashes and odd spaces look the same to a model. One sign for one sign, so positions stay right.
const same = (s) => s.replace(/[\u2018\u2019\u201a\u201b]/g, "'").replace(/[\u201c\u201d\u201e\u201f]/g, '"').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u00a0\u2002-\u200a\u202f\u205f\u3000]/g, ' ');
// Models often leave out an empty line, or add one. The lines with something on them say well enough which place is
// meant, as long as there is only one. Lines that stay the same are left alone, so the file keeps its own empty lines.
function loose(text, old, fresh) {
  const T = text.split('\n'), F = fresh.split('\n'), full = (s) => s.trim() !== '', at = T.map((_, i) => i).filter((i) => full(T[i])), O = old.split('\n').filter(full).map((l) => l.trimEnd()); if (O.length < 2) return null;
  const hits = at.flatMap((_, k) => (O.every((l, j) => k + j < at.length && T[at[k + j]].trimEnd() === l) ? [k] : [])); if (hits.length !== 1) return null;
  const k = hits[0], own = F.map((_, i) => i).filter((i) => full(F[i])), most = Math.min(O.length, own.length); let p = 0, s = 0;
  while (p < most && F[own[p]].trimEnd() === O[p]) p++; while (s < most - p && F[own[own.length - 1 - s]].trimEnd() === O[O.length - 1 - s]) s++;
  const from = p ? at[k + p - 1] + 1 : at[k], to = s ? at[k + O.length - s] : at[k + O.length - 1] + 1, mid = F.slice(p ? own[p - 1] + 1 : 0, s ? own[own.length - s] : F.length);
  if (!s && mid.length && mid.at(-1) === '') mid.pop();
  return [...T.slice(0, from), ...mid, ...T.slice(Math.max(from, to))].join('\n');
}
// Files are shown with line numbers, and small models copy those into the text to replace. Only used when the text as
// it was given is not in the file, and only when what is left points at one place.
function unnumber(old, fresh) {
  const tab = /^\s*\d+\t/, bare = /^\s*\d+$/, clean = (s, tabs) => { const l = s.split('\n').map((x) => (tabs ? x.replace(tab, '') : x)); if (l.length > 1 && bare.test(l.at(-1))) l[l.length - 1] = ''; if (l.length > 1 && bare.test(l[0])) l.shift(); return l.join('\n'); };
  const tabs = old.split('\n').some((l) => tab.test(l)), o = clean(old, tabs); return o === old || !o.trim() ? null : { old_text: o, new_text: clean(fresh, tabs) };
}
function swap(text, a) {
  const old = String(a.old_text ?? ''), fresh = String(a.new_text ?? '');
  // No old text means: add this at the end.
  if (!old.trim()) { if (!fresh.trim()) return { error: 'old_text and new_text are both empty.' }; const gap = !text.trim() ? '' : text.endsWith('\n\n') || /^\r?\n/.test(fresh) ? (text.endsWith('\n') ? '' : '\n') : text.endsWith('\n') ? '\n' : '\n\n'; return { text: (text.trim() ? text : '') + gap + fresh + (fresh.endsWith('\n') ? '' : '\n') }; }
  if (a.replace_all && old.trim()) { const n = text.split(old).length - 1; if (n) return { text: text.split(old).join(fresh) }; }
  if (old.trim() && !text.includes(old)) { const t = same(text), o = same(old), at = t.indexOf(o); if (at >= 0 && t.indexOf(o, at + 1) < 0) return { text: text.slice(0, at) + fresh + text.slice(at + old.length) }; }
  const r = place(text, old, fresh); if (!r.error) return r;
  if (!text.includes(old)) { const t = loose(text, old, fresh); if (t !== null && t !== text) return { text: t }; }
  if (!text.includes(old)) { const n = unnumber(old, fresh), t = n && swap(text, n); if (t && !t.error) return t; }
  const flat = (s) => same(s).replace(/\s+/g, ' ').trim();
  if (flat(fresh).length >= 20 && !text.includes(old) && flat(text).includes(flat(fresh))) return { error: 'new_text is already in the file, so this change was made before. Go on with the next step.' };
  if (flat(old).length < 8 && !text.includes(old)) return { error: 'old_text is not in the file. Copy whole lines from it, without line numbers. To add new_text at the end of the file, leave old_text empty.' };
  return { error: r.error.replace(/Include more surrounding lines\.$/, 'Include more surrounding lines, or set replace_all to true to change every one. To add new_text at the end of the file, leave old_text empty.') };
}

export function plan(repo, name, a, { files = [], seen = new Set() } = {}) {
  if (!a.path) throw new Error('path is required.');
  let { real, rel } = safePath(repo, a.path);
  if (name === 'edit_file' && !fs.existsSync(real)) {
    const m = realFile(files, rel); if (!m.file) throw new Error(`There is no ${rel}. ${m.near.length ? `Use one of these real files:\n${m.near.join('\n')}` : 'Use search to find the right file, or write_file to create it.'}`);
    ({ real, rel } = safePath(repo, m.file));
  }
  const there = fs.existsSync(real); if (there && !fs.statSync(real).isFile()) throw new Error(`${rel} is a folder.`);
  if (there && fs.statSync(real).size > 2e6) throw new Error(`${rel} is too large to change.`);
  const before = there ? fs.readFileSync(real, 'utf8') : null, windows = before !== null && /\r\n/.test(before) && !/[^\r]\n/.test(before), old = windows ? before.replace(/\r\n/g, '\n') : before;
  if (before?.includes('\0')) throw new Error(`${rel} is not a text file.`);
  let after;
  if (name === 'edit_file') { const r = swap(old, a); if (r.error) throw new Error(r.error); after = r.text; }
  else {
    if (typeof a.content !== 'string') throw new Error('content is required.');
    // Writing over a file nobody has looked at loses what was in it.
    if (there && old.trim() && !seen.has(rel)) throw new Error(`${rel} already exists and you have not read it. Read it first, then change the lines that need it with edit_file.`);
    const long = (t) => t.split('\n').length;
    if (there && long(old) > 150 && long(a.content) < long(old) * 0.6) throw new Error(`${rel} has ${long(old)} lines and this would throw most of them away. Change only the lines that need it, with edit_file.`);
    after = a.content.endsWith('\n') || !a.content ? a.content : a.content + '\n';
  }
  const gap = String(name === 'edit_file' ? a.new_text ?? '' : a.content).match(GAPS)?.[0];
  if (gap && !(old || '').includes(gap)) throw new Error(`You left code out ("${gap}"). What you write is saved exactly as it is, so write every line. To change only a part, use edit_file with just those lines.`);
  if (after === old) throw new Error('This changes nothing: the file already says that.');
  return { rel, real, before, after: windows ? after.replace(/\r?\n/g, '\r\n') : after, shown: changeText(rel, 1, old ?? '', after) };
}
export function write(p) { fs.mkdirSync(path.dirname(p.real), { recursive: true }); fs.writeFileSync(p.real, p.after); }

// `steps` holds, for each question, what every changed file was before it.
export function remember(steps, turn, p) {
  let s = steps.at(-1); if (s?.turn !== turn) steps.push((s = { turn, files: [] }));
  const f = s.files.find((x) => x.rel === p.rel); if (f) f.after = mark(p.after); else s.files.push({ rel: p.rel, before: p.before, after: mark(p.after) });
  while (steps.length > 1 && steps.reduce((n, x) => n + x.files.reduce((k, y) => k + (y.before?.length || 0), 0), 0) > 5e6) steps.shift();
}
// Puts the files of the last question back. All of them or none, and never over something changed since.
export function undo(repo, steps) {
  const s = steps.at(-1); if (!s) throw new Error('There is nothing to undo.');
  const now = s.files.map((f) => { const { real } = safePath(repo, f.rel); return { ...f, real, text: fs.existsSync(real) ? fs.readFileSync(real, 'utf8') : null }; });
  const other = now.filter((f) => mark(f.text) !== f.after).map((f) => f.rel);
  if (other.length) throw new Error(`Nothing was undone, because ${other.join(', ')} changed after that.`);
  for (const f of now) if (f.before === null) fs.rmSync(f.real, { force: true }); else { fs.mkdirSync(path.dirname(f.real), { recursive: true }); fs.writeFileSync(f.real, f.before); } // its folder may be gone too
  steps.pop(); return { turn: s.turn, files: now.map((f) => f.rel) };
}
