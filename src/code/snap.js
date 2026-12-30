import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { HOME } from '../config.js';
import { exec } from '../exec.js';

// A command can change any file of the project. A picture of the files before and after it, kept in a store of its own and
// never in the project's git, tells which ones it changed, so those can be undone too. (An idea from Cline.)
const DIR = path.join(HOME, 'snaps'), BIG = 2e6, MANY = 8000;
const SKIP = ['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.next', 'target', '.build', 'DerivedData', 'Pods', '.DS_Store', '*.pyc'];
const size = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0); } catch { return 0; } };
if (size(DIR) > 3e8) fs.rmSync(DIR, { recursive: true, force: true }); // what undo needs is kept with the chat, not here
const store = (repo) => path.join(DIR, crypto.createHash('sha256').update(repo).digest('hex').slice(0, 16));
const git = (repo, args) => exec('git', ['--git-dir', store(repo), '--work-tree', repo, '-c', 'core.autocrlf=false', '-c', 'gc.auto=0', ...args], { cwd: repo, timeout: 30000, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
export async function snap(repo, files) {
  if (files.length > MANY) return '';
  const at = store(repo);
  if (!fs.existsSync(path.join(at, 'HEAD'))) { fs.mkdirSync(DIR, { recursive: true, mode: 0o700 }); if ((await exec('git', ['init', '-q', '--bare', at])).code) return ''; fs.mkdirSync(path.join(at, 'info'), { recursive: true }); fs.writeFileSync(path.join(at, 'info/attributes'), '* -text -filter -ident\n'); }
  const large = files.filter((f) => { try { return fs.statSync(path.join(repo, f)).size > BIG; } catch { return false; } });
  fs.writeFileSync(path.join(at, 'info/exclude'), [...SKIP, ...large.map((f) => '/' + f.replace(/[\\*?[\]!# ]/g, '\\$&'))].join('\n') + '\n');
  if ((await git(repo, ['add', '-A', '--ignore-errors', '.'])).code > 1) return '';
  const r = await git(repo, ['write-tree']); return r.code === 0 ? r.stdout.trim() : '';
}
// The files that differ, with their text before. `lost` are the ones that are not text or too many to keep.
export async function changed(repo, a, b) {
  if (!a || !b || a === b) return { files: [], lost: [] };
  const list = (await git(repo, ['diff-tree', '-r', '-z', '--no-renames', '--name-status', a, b])).stdout.split('\0').filter(Boolean), files = [], lost = [];
  for (let i = 0; i + 1 < list.length; i += 2) {
    const [how, rel] = [list[i], list[i + 1]], real = path.join(repo, rel); if (files.length >= (how === 'D' ? 1000 : 60)) { lost.push(rel); continue; } // what was deleted matters most, because nobody may have been asked
    let before = null, after = null;
    if (how !== 'A') before = (await git(repo, ['cat-file', 'blob', `${a}:${rel}`])).stdout;
    if (how !== 'D') try { after = fs.readFileSync(real, 'utf8'); } catch { continue; }
    if (/[\0\ufffd]/.test((before || '') + (after || ''))) lost.push(rel); else files.push({ rel, real, before, after });
  }
  return { files, lost };
}
