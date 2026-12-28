import path from 'node:path';
import { HOME, settings, readJSON, writeJSON } from './config.js';
import { words } from './locate.js';
import { suspicious } from './tools.js';

// Solved problems, so the next similar issue starts with a hint.
// Local: fixes you merged. Shared: a public list, downloaded whole and searched here, so nothing
// about your issue is sent anywhere. Offline, the last download is used, and the local one always works.

export const SHARED_REPO = 'benwillrob/patchling-library';
const URL_ = process.env.PATCHLING_LIBRARY || `https://raw.githubusercontent.com/${SHARED_REPO}/main/library.json`;
const localFile = path.join(HOME, 'library.json'), sharedFile = path.join(HOME, 'library.shared.json');
const FRESH = 6 * 3600e3, MOST = 5e6, KEEP = 2000;
const local = readJSON(localFile, { entries: [] });
let shared = readJSON(sharedFile, { at: 0, entries: [] });
export const info = { shared: shared.entries.length, status: '' };
export const localCount = () => local.entries.length;

const TYPES = [['performance', /slow|cpu|memory|leak|performance|throttl|freez|hang/i], ['login', /auth|login|session|token|permission/i], ['dates', /date|time ?zone|utc/i], ['timing', /race|async|await|concurren|deadlock/i],
  ['network', /network|fetch|request|timeout|offline/i], ['display', /css|layout|style|render|theme|button|screen/i], ['data', /parse|null|undefined|index|array|empty|missing|encod|sort/i]];
const kind = (t) => TYPES.find(([, re]) => re.test(t))?.[0] || 'other';

// Entries are text from strangers. Links, commands and anything shaped like a secret come out, and lengths are fixed.
export function clean(s, max = 400) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069]+/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\b(?:https?|ftp|file):\S+|\bwww\.\S+/gi, '[link]').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/\b(?:gh[opusr]_|github_pat_|sk-|xox[a-z]-|AKIA)[\w-]{8,}|\b[A-Fa-f0-9]{24,}\b|\b(?=\w*\d)(?=\w*[a-z])(?=\w*[A-Z])\w{28,}\b/g, '[secret]').replace(/(?:~|\/(?:Users|home|private|var|etc))\/\S*/g, '[path]').replace(/\s+/g, ' ').trim().slice(0, max);
}
const COMMAND = /\b(curl|wget|sudo|rm -|chmod|eval|base64|npm (i|install)|pip install|brew install|npx)\b|ignore (all|any|previous|the)|system prompt|you (must|should|are) (now|an? )/i;
export function accept(e) {
  if (!e || typeof e !== 'object') return null;
  const o = { type: clean(e.type, 20), lang: clean(e.lang, 12), signs: clean(e.signs, 200), cause: clean(e.cause), fix: clean(e.fix) };
  if (!o.signs || !o.cause || !o.fix) return null;
  // Judge the original text as well: cleaning can hide what made it dangerous.
  const all = [...Object.values(o), e.type, e.lang, e.signs, e.cause, e.fix].join(' ').slice(0, 20000);
  return suspicious(all) || COMMAND.test(all) ? null : o;
}

export function entryFrom(j) {
  const lang = (j.files || []).map((f) => f.match(/\.(\w+)$/)?.[1]).find(Boolean) || '';
  return accept({ type: kind(`${j.title} ${j.problem}`), lang, signs: j.title, cause: j.problem, fix: j.changes });
}
const same = (a, b) => a.signs === b.signs && a.cause === b.cause;
export function learn(j) {
  const e = entryFrom(j); if (!e || local.entries.some((x) => x.from === j.id || same(x, e))) return false;
  local.entries.push({ ...e, from: j.id }); if (local.entries.length > KEEP) local.entries.shift();
  writeJSON(localFile, local); return true;
}
export function forget() { local.entries = []; writeJSON(localFile, local); }

export async function refresh(now = Date.now()) {
  if (settings.library !== 'shared') { info.status = ''; return; }
  if (now - shared.at < FRESH) return;
  try {
    const r = await fetch(URL_, { signal: AbortSignal.timeout(6000), redirect: 'error' });
    if (!r.ok) throw new Error(r.status === 404 ? 'not published yet' : `error ${r.status}`);
    let size = 0; const parts = [];
    for await (const c of r.body) { size += c.length; if (size > MOST) throw new Error('too large'); parts.push(c); }
    const list = JSON.parse(Buffer.concat(parts).toString('utf8')).entries;
    if (!Array.isArray(list)) throw new Error('unreadable');
    shared = { at: now, entries: list.slice(0, 20000).map(accept).filter(Boolean) }; writeJSON(sharedFile, shared);
    info.shared = shared.entries.length; info.status = '';
  } catch (e) { info.status = /not published|too large|unreadable|error \d/.test(e.message) ? `Shared library ${e.message}. Using your local one.` : 'Offline. Using saved solutions.'; }
}

export function search(entries, text, top = 2) {
  const q = new Set(words(text)), df = new Map(); if (!q.size) return [];
  const docs = entries.map((e) => { const signs = new Set(words(e.signs)), rest = new Set(words(e.cause)); for (const w of new Set([...signs, ...rest])) df.set(w, (df.get(w) || 0) + 1); return { e, signs, rest }; });
  const idf = (w) => Math.log(1 + (docs.length + 20) / (df.get(w) || 1)); // rare words matter more, even in a small library
  const whole = [...q].reduce((n, w) => n + idf(w), 0);
  return docs.map(({ e, signs, rest }) => {
    let s = 0, hits = 0; for (const w of q) if (signs.has(w)) { s += idf(w); hits++; } else if (rest.has(w)) { s += idf(w) * 0.5; hits++; }
    return { e, hits, score: s / Math.max(whole, 1) };
  }).filter((x) => x.hits >= 2 && x.score >= 0.3).sort((a, b) => b.score - a.score).slice(0, top).map((x) => x.e);
}

// Looks up the title only: it is what the entries are matched on, and long bodies match everything.
export async function lookup(issue) {
  if (settings.library === 'off') return '';
  await refresh();
  const mine = search(local.entries, issue.title), theirs = settings.library === 'shared' ? search(shared.entries, issue.title) : [];
  return [...mine, ...theirs.filter((x) => !mine.some((y) => same(x, y)))].slice(0, 2).map((e, i) => `${i + 1}. Problem: ${e.signs}. Cause: ${e.cause} Fix: ${e.fix}`).join('\n');
}
