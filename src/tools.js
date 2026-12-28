import fs from 'node:fs';
import path from 'node:path';
import { exec } from './exec.js';
import { runSandboxed } from './sandbox.js';
import { show } from './pieces.js';

const fn = (name, description, properties, required) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });
const str = (description) => ({ type: 'string', description }), int = (description) => ({ type: 'integer', description });
export const definitions = [
  fn('list_files', 'List tracked and new files, optionally under a folder.', { path: str('Folder, relative to the repo') }, []),
  fn('search', 'Search file contents with an extended regular expression. Returns file:line matches.', { pattern: str('Regex'), path: str('Optional file or folder') }, ['pattern']),
  fn('show_code', 'Show one function in full, with what it calls and who calls it. Give a name, or a path and line. The best way to read code.', { name: str('Function name'), path: str('File path'), line: int('A line inside it') }, []),
  fn('read_file', 'Read up to 120 lines of a file. Only for text that is not in a function; otherwise use show_code.', { path: str('File path'), start_line: int('First line, default 1') }, ['path']),
  fn('edit_file', 'Replace one exact piece of text in a file. old_text must match exactly once, without line numbers.', { path: str('File path'), old_text: str('Exact existing text'), new_text: str('Replacement') }, ['path', 'old_text', 'new_text']),
  fn('write_file', 'Create a new file, or fully replace a small one.', { path: str('File path'), content: str('Full content') }, ['path', 'content']),
  fn('run', 'Run a shell command in the repo, e.g. tests. No network. 2 minute limit.', { command: str('Shell command') }, ['command']),
  fn('finish', 'Call when the fix is complete and checked, or when you cannot fix it.', { fixed: { type: 'boolean', description: 'true if the issue is fixed' }, title: str('Short pull request title'), problem: str('What was wrong and why it happened, in 1 to 3 plain sentences. If you could not fix it, why not'), changes: str('What you changed and how that fixes it, in 1 to 4 plain sentences') }, ['fixed', 'title', 'problem', 'changes']),
];

// The sandbox is what actually protects these files. This is so you hear about an attempt.
export const suspicious = (cmd) => /\.ssh\b|\.aws\b|\.config\/gh|\.netrc|\.gnupg|\.npmrc|_history\b|Keychains|id_(rsa|ed25519|ecdsa)|security\s+(find|dump)|\.patchling\b/i.test(cmd || '');

export function clip(s, max = 5000) {
  return s.length <= max ? s : s.slice(0, max * 0.4) + `\n... [${s.length - max} characters cut] ...\n` + s.slice(-max * 0.6);
}

// Resolves links before checking, so a symlink cannot lead a file tool out of the repo.
export function safePath(repo, p) {
  const root = fs.realpathSync(repo);
  const abs = path.resolve(root, String(p ?? '.').replace(/^\/+(?=repo\/)/, ''));
  let probe = abs; const rest = [];
  for (;;) {
    let st; try { st = fs.lstatSync(probe); } catch {}
    if (st) break;
    rest.unshift(path.basename(probe)); probe = path.dirname(probe);
  }
  const real = path.join(fs.realpathSync(probe), ...rest);
  const rel = path.relative(root, real);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('That path is outside the repo.');
  if (rel.split(path.sep).some((s) => s.toLowerCase() === '.git')) throw new Error('.git is off limits.');
  return { real, rel: rel || '.' };
}

// Models guess file names. The app knows the real ones, so a wrong guess is never a dead end:
// it opens the file when only one can be meant, and otherwise names the closest ones.
const bare = (p) => path.basename(p).toLowerCase().replace(/\.[a-z]+$/, '').replace(/[-_.]/g, '');
export function realFile(files, guess) {
  if (files.includes(guess)) return { file: guess };
  const ext = path.extname(guess), same = files.filter((f) => bare(f) === bare(guess) && (!ext || path.extname(f) === ext));
  const tail = same.filter((f) => guess.endsWith(f) || f.endsWith(`/${guess}`));
  if (tail.length === 1 || same.length === 1) return { file: (tail.length === 1 ? tail : same)[0], guessed: true };
  const words = path.basename(guess).replace(ext, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const near = files.map((f) => ({ f, n: (bare(f) === bare(guess) ? 5 : 0) + words.filter((w) => path.basename(f).toLowerCase().includes(w)).length + (path.dirname(f) === path.dirname(guess) ? 0.5 : 0) }))
    .filter((x) => x.n >= 0.5).sort((a, b) => b.n - a.n).slice(0, 6).map((x) => x.f);
  return { near };
}
const missing = (guess, near) => new Error(`There is no ${guess}. ${near.length ? `Use one of these real files:\n${near.join('\n')}` : 'Use search to find the right file.'}`);

// Finds the text to replace. Small models add line numbers or get the indentation wrong, so when the
// exact text is not there, lines are compared without those. It still has to match exactly one place.
export function place(text, old, fresh) {
  const count = old ? text.split(old).length - 1 : 0;
  if (count === 1) return { text: text.replace(old, () => fresh) };
  if (count > 1) return { error: `old_text appears ${count} times. Include more surrounding lines.` };
  const trimmed = (s) => s.replace(/^\s*\n|\n\s*$/g, '').split('\n'), numbered = (l) => l.filter((x) => x.trim()).every((x) => /^\s*\d+\t/.test(x));
  const bare = (l) => (numbered(l) ? l.map((x) => x.replace(/^\s*\d+\t/, '')) : l);
  const lines = text.split('\n'), want = bare(trimmed(old || '')), put = bare(trimmed(fresh || ''));
  if (!want.some((l) => l.trim())) return { error: 'old_text is empty. Give the exact lines to replace.' };
  const at = []; for (let i = 0; i + want.length <= lines.length; i++) if (want.every((l, k) => l.trim() === lines[i + k].trim())) at.push(i);
  if (at.length > 1) return { error: `old_text appears ${at.length} times. Include more surrounding lines.` };
  if (at.length === 1) {
    // Shift the new lines by however far off the indentation of the old ones was.
    const k = want.findIndex((l) => l.trim()), lead = (l) => l.match(/^[ \t]*/)[0], real = lead(lines[at[0] + k]), given = lead(want[k]);
    const shift = (l) => (!l.trim() ? l : real.startsWith(given) ? real.slice(given.length) + l : given.startsWith(real) && l.startsWith(given.slice(real.length)) ? l.slice(given.length - real.length) : l);
    lines.splice(at[0], want.length, ...(fresh ? put.map(shift) : [])); return { text: lines.join('\n') };
  }
  // Show the closest real lines, so it can copy them without reading the file again.
  const words = (s) => new Set(s.match(/\w{3,}/g) || []), w = words(want.join(' '));
  let best = -1, most = 0; for (let i = 0; i < lines.length; i++) { const n = [...words(lines.slice(i, i + want.length).join(' '))].filter((x) => w.has(x)).length; if (n > most) { most = n; best = i; } }
  return { error: `old_text is not in the file.${best < 0 ? ' Nothing in this file is like it, so this is the wrong file.' : ` The closest lines are:\n${lines.slice(Math.max(0, best - 1), best + Math.min(want.length, 20) + 1).join('\n').slice(0, 2000)}\nCopy old_text from these lines.`}` };
}

export async function callTool(dir, name, a, signal, maxChars = 12000) {
  const repo = path.join(dir, 'repo');
  let real = '';
  if (a?.path && ['show_code', 'read_file', 'edit_file', 'search', 'list_files'].includes(name)) {
    const { rel, real: at } = safePath(repo, a.path);
    if (['show_code', 'read_file'].includes(name) && !a.name && fs.existsSync(at) && fs.statSync(at).isDirectory()) return `${rel} is a folder. It holds:\n${await runTool(dir, repo, 'list_files', { path: rel }, signal, maxChars)}`;
    if (!fs.existsSync(at)) {
      const files = (await exec('git', ['ls-files', '-co', '--exclude-standard'], { cwd: repo, signal })).stdout.split('\n').filter(Boolean);
      const m = realFile(files, rel);
      if (name === 'search') { a.path = m.file || '.'; real = `There is no ${rel}. Searched ${m.file || 'the whole repo'}.\n`; }
      else if (name === 'list_files' || !m.file) throw missing(rel, m.file ? [m.file] : name === 'list_files' ? [...new Set(files.map((f) => path.dirname(f)))].filter((d) => d !== '.').slice(0, 12) : m.near);
      else { a.path = m.file; real = `There is no ${rel}. This is ${m.file}.\n`; }
    }
  }
  return real + await runTool(dir, repo, name, a, signal, maxChars);
}
async function runTool(dir, repo, name, a, signal, maxChars) {
  switch (name) {
    case 'list_files': {
      const { rel } = safePath(repo, a.path || '.');
      const r = await exec('git', ['ls-files', '-co', '--exclude-standard', '--', rel], { cwd: repo, signal });
      const files = r.stdout.split('\n').filter(Boolean);
      return files.slice(0, 200).join('\n') + (files.length > 200 ? `\n... ${files.length - 200} more. Pass a folder to narrow it.` : '') || 'No files.';
    }
    case 'search': {
      if (!a.pattern) throw new Error('pattern is required.');
      const { rel } = safePath(repo, a.path || '.');
      const r = await exec('git', ['grep', '-nIE', '--untracked', '-e', a.pattern, '--', rel], { cwd: repo, signal });
      if (r.code > 1) throw new Error(r.out.slice(0, 300));
      const lines = r.stdout.split('\n').filter(Boolean).map((l) => l.slice(0, 220));
      return lines.slice(0, 50).join('\n') + (lines.length > 50 ? `\n... ${lines.length - 50} more matches` : '') || 'No matches.';
    }
    case 'show_code': {
      if (!a.name && !a.path) throw new Error('Give a function name, or a path and line.');
      const rel = a.path ? safePath(repo, a.path).rel : undefined;
      const r = await exec('git', ['ls-files', '-co', '--exclude-standard'], { cwd: repo, signal });
      return show(repo, r.stdout.split('\n').filter(Boolean), { path: rel, line: a.line, name: a.name }, { max: Math.min(9000, maxChars) });
    }
    case 'read_file': {
      const { real } = safePath(repo, a.path);
      if (fs.statSync(real).size > 2e6) throw new Error('File is too large to read.');
      const lines = fs.readFileSync(real, 'utf8').split('\n');
      const requested = Math.trunc(Number(a.start_line));
      const from = Number.isFinite(requested) && requested > 0 ? requested : 1;
      if (from > lines.length) throw new Error(`start_line ${from} is past the end of this ${lines.length}-line file; use start_line 1.`);
      const to = Math.min(lines.length, from + 119);
      // Stop at a whole line when room is short, and say where to carry on.
      let out = '', last = from - 1;
      for (; last < to; last++) { const l = `${last + 1}\t${lines[last].slice(0, 400)}\n`; if (out && out.length + l.length > maxChars) break; out += l; }
      return out.trimEnd() + (last < lines.length ? `\n[lines ${from}-${last} of ${lines.length}; continue with start_line ${last + 1}, or search for what you need]` : '');
    }
    case 'edit_file': {
      const { real, rel } = safePath(repo, a.path);
      const text = fs.readFileSync(real, 'utf8');
      const done = place(text, a.old_text ?? '', a.new_text ?? ''); if (done.error) throw new Error(done.error);
      if (done.text === text) throw new Error('old_text and new_text are the same, so nothing changed.');
      fs.writeFileSync(real, done.text);
      return `Edited ${rel}.`;
    }
    case 'write_file': {
      const { real, rel } = safePath(repo, a.path);
      fs.mkdirSync(path.dirname(real), { recursive: true });
      fs.writeFileSync(real, a.content ?? '');
      return `Wrote ${rel}.`;
    }
    case 'run': {
      if (!a.command) throw new Error('command is required.');
      const r = await runSandboxed(dir, a.command, { signal });
      return `exit code ${r.code}${r.timedOut ? ' (timed out)' : ''}\n${clip(r.out, Math.min(5000, maxChars))}`;
    }
    default: throw new Error(`There is no tool called ${name}.`);
  }
}
