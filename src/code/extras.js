import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOME } from '../config.js';
import { clip, safePath } from '../tools.js';

// What a person or a project adds with plain files, in the same places and form as Claude Code:
// .claude/commands, .claude/skills and .claude/agents, plus AGENTS.md or CLAUDE.md with instructions.
const alone = () => process.env.PATCHLING_CODE_ALONE || process.env.NODE_TEST_CONTEXT;
const roots = (repo) => [{ dir: path.join(repo, '.claude'), from: 'project' }, { dir: HOME, from: 'you' }, ...(alone() ? [] : [{ dir: path.join(os.homedir(), '.claude'), from: 'you' }])];
const read = (f) => { try { return fs.statSync(f).size < 2e5 ? fs.readFileSync(f, 'utf8') : ''; } catch { return ''; } };
// A link in a project must not lead to a file outside of it.
const readIn = (repo, rel) => { try { return read(safePath(repo, rel).real); } catch { return ''; } };

// The lines between --- at the top of a file, and the text below them.
export function parts(text) {
  const m = text.match(/^---\r?\n([^]*?)\r?\n---[ \t]*\r?\n?/), d = {}; let key = '';
  for (const line of (m?.[1] || '').split(/\r?\n/)) {
    const k = line.match(/^([\w-]+):\s*(.*)$/);
    if (k) { key = k[1].toLowerCase(); d[key] = k[2].replace(/^[>|][+-]?\s*$/, '').replace(/^(["'])(.*)\1$/, '$2').trim(); } else if (key && /^\s+\S/.test(line)) d[key] = `${d[key]} ${line.trim().replace(/^- /, '')}`.trim();
  }
  return { ...d, body: (m ? text.slice(m[0].length) : text).trim() };
}
function find(dir, want, deep = 3, rel = '') {
  let list; try { list = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return []; }
  return list.flatMap((e) => { const at = rel ? `${rel}/${e.name}` : e.name; return e.name.startsWith('.') ? [] : e.isDirectory() ? (deep ? find(dir, want, deep - 1, at) : []) : want(e.name) ? [at] : []; }).slice(0, 200);
}
function all(repo, kind, want, name) {
  const out = new Map();
  for (const { dir, from } of roots(repo)) for (const rel of find(path.join(dir, kind), want)) {
    const file = path.join(dir, kind, rel), text = from === 'project' ? readIn(repo, path.relative(repo, file)) : read(file); if (!text) continue;
    const p = parts(text), n = name(rel, p); if (n && !out.has(n)) out.set(n, { ...p, name: n, file, from, note: p.description || p.body.split('\n')[0].replace(/^#+\s*/, '').slice(0, 120) });
  }
  return [...out.values()].sort((a, b) => (a.from === 'project' ? 0 : 1) - (b.from === 'project' ? 0 : 1) || a.name.localeCompare(b.name));
}
const md = (n) => n.endsWith('.md');
export const commands = (repo) => all(repo, 'commands', md, (rel) => rel.slice(0, -3).replaceAll('/', ':'));
export const skills = (repo) => all(repo, 'skills', (n) => n === 'SKILL.md', (rel, p) => p.name || path.basename(path.dirname(rel)));
export const agents = (repo) => all(repo, 'agents', md, (rel, p) => p.name || path.basename(rel, '.md'));

// Fills in a command: $ARGUMENTS, $1 to $9, and !`command`, which is replaced by what that command prints.
export async function fill(text, args, run) {
  const words = [...args.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]), uses = /\$ARGUMENTS|\$[1-9]\b/.test(text);
  let out = ''; let at = 0;
  // The commands are found before anything is filled in, so an argument can never become a command.
  for (const m of text.matchAll(/(?<=^|\s)!`([^`\n]+)`/g)) { out += give(text.slice(at, m.index)) + '```\n' + clip((await run(m[1])).trim(), 4000) + '\n```'; at = m.index + m[0].length; }
  function give(s) { return s.replace(/\$ARGUMENTS|\$([1-9])\b/g, (_, n) => (n ? words[n - 1] ?? '' : args)); }
  out += give(text.slice(at)); return uses || !args ? out : `${out}\n\n${args}`;
}
// The other files of a skill, which its text may point to.
export function skillFile(skill, name) {
  const dir = path.dirname(skill.file); if (!name) return find(dir, (n) => n !== 'SKILL.md').slice(0, 30);
  const text = read(safePath(dir, name).real); if (!text) throw new Error(`The skill ${skill.name} has no file ${name}.`); return text;
}

// ---- Instructions that are always read

const NAMES = ['AGENTS.md', 'CLAUDE.md'];
export const memoryFile = (repo) => NAMES.find((f) => fs.existsSync(path.join(repo, f))) || 'AGENTS.md';
// A line that says @other.md brings in that file.
const include = (repo, text) => text.replace(/^@([\w./-]+)\s*$/gm, (line, f) => readIn(repo, f).trim() || line);
export function instructions(repo) {
  const own = [[path.join(HOME, 'AGENTS.md'), 'you, for all projects'], ...(alone() ? [] : [[path.join(os.homedir(), '.claude/CLAUDE.md'), 'you, for all projects']])].map(([f, from]) => ({ file: f, from, text: read(f).trim() }));
  const main = memoryFile(repo);
  return [...own, ...[main, 'CLAUDE.local.md'].map((f) => ({ file: f, from: 'the project', text: include(repo, readIn(repo, f)).trim() }))].filter((x) => x.text);
}
// Folders can have instructions of their own. Those are read along with the first file opened in them.
export function nested(repo, rel, known) {
  const out = []; let dir = path.dirname(rel);
  for (; dir !== '.' && !dir.startsWith('..'); dir = path.dirname(dir)) for (const f of NAMES) { const at = `${dir}/${f}`; if (at === rel || known.includes(at)) continue; const t = readIn(repo, at).trim(); if (t) { known.push(at); out.unshift(`[Instructions for ${dir}/, from ${at}]\n${clip(t, 1500)}`); break; } }
  return out.join('\n\n');
}
// What the instructions file says after one more thing to remember.
export function noted(repo, text) {
  const { real, rel } = safePath(repo, memoryFile(repo)), before = fs.existsSync(real) ? fs.readFileSync(real, 'utf8') : null, line = `- ${text.replace(/\s*\n\s*/g, ' ').trim()}\n`;
  const old = before === null ? '' : before.replace(/\n*$/, '\n'), at = old.search(/^## Remember$/m);
  if (at < 0) return { rel, real, before, after: `${old}${old.trim() ? '\n' : ''}## Remember\n\n${line}` };
  const next = old.slice(at + 3).search(/^#/m), end = next < 0 ? old.length : at + 3 + next;
  return { rel, real, before, after: old.slice(0, end).replace(/\n*$/, '\n') + line + (next < 0 ? '' : `\n${old.slice(end)}`) };
}
