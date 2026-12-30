import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exec } from '../exec.js';
import { clip, safePath } from '../tools.js';
import { instructions } from './extras.js';

const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const run = (repo, args, signal) => exec('git', args, { cwd: repo, signal });

// The folder is all the model can see and change, so it has to be a project and not everything the person has.
export function checkFolder(folder) {
  let real; try { real = fs.realpathSync(String(folder || '')); } catch { throw new Error('That folder does not exist any more.'); }
  if (!fs.statSync(real).isDirectory()) throw new Error('Pick a folder, not a file.');
  const home = fs.realpathSync(os.homedir()), inside = path.relative(home, real).split(path.sep);
  if (real === home || home.startsWith(real === '/' ? '/' : real + path.sep)) throw new Error('Pick the folder of one project, not your whole home folder.');
  if (!inside[0].startsWith('..') && (/^\.[^.]/.test(inside[0]) || inside[0] === 'Library')) throw new Error('That folder holds settings of your Mac or your apps. Pick a project folder.');
  if (/^\/(System|Library|usr|bin|sbin|etc|private\/etc|Applications|opt)(\/|$)/.test(real)) throw new Error('That folder belongs to macOS. Pick a project folder.');
  return real;
}

const SKIP = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next', 'target', '.build', 'DerivedData', 'Pods', '.DS_Store']);
function walk(repo, rel, out = []) {
  let list; try { list = fs.readdirSync(path.join(repo, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of list.sort((a, b) => a.isDirectory() - b.isDirectory() || a.name.localeCompare(b.name))) {
    if (SKIP.has(e.name) || out.length >= 4000) continue;
    const at = rel === '.' ? e.name : `${rel}/${e.name}`;
    if (e.isDirectory()) walk(repo, at, out); else if (e.isFile()) out.push(at);
  }
  return out;
}
export const usesGit = async (repo) => (await run(repo, ['rev-parse', '--is-inside-work-tree'])).stdout.trim() === 'true';
// Every file of the project, without what git ignores. Works in folders without git too.
export async function listFiles(repo, rel = '.', signal) {
  const r = await run(repo, ['ls-files', '-co', '--exclude-standard', '--', rel], signal);
  const files = r.code === 0 ? [...new Set(r.stdout.split('\n').filter((f) => f && !/(^|\/)(node_modules|\.venv|venv|__pycache__)\//.test(f)))].slice(0, 20000).filter((f) => fs.existsSync(path.join(repo, f))) : [];
  if (files.length) return files;
  try { if (fs.statSync(path.join(repo, rel)).isFile()) return [rel]; } catch { return []; }
  return walk(repo, rel);
}
export async function search(repo, { pattern, path: where }, signal) {
  if (!pattern) throw new Error('pattern is required.');
  let { rel } = safePath(repo, where || '.'), lead = '';
  if (!fs.existsSync(path.join(repo, rel))) { lead = `There is no ${rel}. Searched the whole project.\n`; rel = '.'; }
  const how = (await usesGit(repo)) ? ['--untracked'] : ['--no-index', '--exclude-standard'];
  const r = await run(repo, ['grep', '-nIE', ...how, '-e', String(pattern), '--', rel, ...[...SKIP].filter((d) => d !== '.git').map((d) => `:(exclude,glob)**/${d}/**`)], signal);
  if (r.code > 1) throw new Error(r.out.slice(0, 300));
  const lines = r.stdout.split('\n').filter(Boolean).map((l) => l.slice(0, 220));
  return lead + (lines.slice(0, 50).join('\n') + (lines.length > 50 ? `\n... ${lines.length - 50} more matches` : '') || 'No matches.');
}

// The command that tests this project, when it is plain to see.
export function testCommand(repo) {
  const has = (f) => fs.existsSync(path.join(repo, f)), text = (f) => read(path.join(repo, f));
  try { const t = JSON.parse(text('package.json')).scripts?.test; if (t && !/no test specified/.test(t)) return has('pnpm-lock.yaml') ? 'pnpm test' : has('yarn.lock') ? 'yarn test' : 'npm test'; } catch {}
  if (has('Cargo.toml')) return 'cargo test';
  if (has('go.mod')) return 'go test ./...';
  if (has('Package.swift')) return 'swift test';
  if (has('pytest.ini') || has('conftest.py') || /pytest/.test(text('pyproject.toml') + text('requirements.txt') + text('requirements-dev.txt'))) return 'python3 -m pytest -q';
  return /^test:/m.test(text('Makefile')) ? 'make test' : '';
}

// What the model is told about the project before the first question.
export async function about(repo) {
  const files = await listFiles(repo), git = await usesGit(repo);
  const folders = new Map(); for (const f of files) { const d = path.dirname(f); folders.set(d, (folders.get(d) || 0) + 1); }
  const shown = files.length <= 60 ? files.join('\n') : [...files.filter((f) => !f.includes('/')).slice(0, 30), ...[...folders].filter(([d]) => d !== '.').sort((a, b) => b[1] - a[1]).slice(0, 30).map(([d, n]) => `${d}/ (${n} files)`)].join('\n');
  const branch = git ? (await run(repo, ['branch', '--show-current'])).stdout.trim() : '', changed = git ? (await run(repo, ['status', '--short', '--no-renames'])).stdout.trimEnd() : '', test = testCommand(repo);
  return [`Project: ${path.basename(repo)}. You are inside its folder already, so write paths like the ones below, without the project's name in front.`, `Files (${files.length}):\n${shown || 'It is empty.'}`, git ? `Git branch: ${branch || 'none'}. ${changed ? `Not committed yet:\n${clip(changed, 600)}` : 'Everything is committed.'}` : 'It does not use git.',
    test && `Tests run with: ${test}`, ...instructions(repo).map((x) => `Instructions from ${x.from}, in ${path.basename(x.file)}:\n${clip(x.text, 3000)}`)].filter(Boolean).join('\n\n');
}
// Files the person points at with @name.
export function mentioned(text, files) {
  const out = [];
  for (const [, name] of text.matchAll(/(?:^|\s)@([\w./~+-]*[\w/])/g)) { const f = files.find((x) => x === name) || files.filter((x) => x.endsWith(`/${name}`))[0]; if (f && !out.includes(f)) out.push(f); }
  return out.slice(0, 5);
}
export async function person(repo) {
  const get = async (k) => (await run(repo, ['config', k])).stdout.trim(), name = await get('user.name'), email = await get('user.email');
  return name && email ? { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email } : {};
}
