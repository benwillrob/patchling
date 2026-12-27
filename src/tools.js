import fs from 'node:fs';
import path from 'node:path';
import { exec } from './exec.js';
import { runSandboxed } from './sandbox.js';

const fn = (name, description, properties, required) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });
const str = (description) => ({ type: 'string', description }), int = (description) => ({ type: 'integer', description });
export const definitions = [
  fn('list_files', 'List tracked and new files, optionally under a folder.', { path: str('Folder, relative to the repo') }, []),
  fn('search', 'Search file contents with an extended regular expression. Returns file:line matches.', { pattern: str('Regex'), path: str('Optional file or folder') }, ['pattern']),
  fn('read_file', 'Read up to 200 lines of a file.', { path: str('File path'), start_line: int('First line, default 1') }, ['path']),
  fn('edit_file', 'Replace one exact piece of text in a file. old_text must match exactly once, without line numbers.', { path: str('File path'), old_text: str('Exact existing text'), new_text: str('Replacement') }, ['path', 'old_text', 'new_text']),
  fn('write_file', 'Create a new file, or fully replace a small one.', { path: str('File path'), content: str('Full content') }, ['path', 'content']),
  fn('run', 'Run a shell command in the repo, e.g. tests. No network. 2 minute limit.', { command: str('Shell command') }, ['command']),
  fn('finish', 'Call when the fix is complete and checked, or when you cannot fix it.', { fixed: { type: 'boolean', description: 'true if the issue is fixed' }, title: str('Short pull request title'), summary: str('What was wrong, what changed, how it was checked') }, ['fixed', 'title', 'summary']),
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

export async function callTool(dir, name, a, signal, maxChars = 12000) {
  const repo = path.join(dir, 'repo');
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
    case 'read_file': {
      const { real } = safePath(repo, a.path);
      if (fs.statSync(real).size > 2e6) throw new Error('File is too large to read.');
      const lines = fs.readFileSync(real, 'utf8').split('\n');
      const from = Math.max(1, +a.start_line || 1), to = Math.min(lines.length, from + 199);
      // Stop at a whole line when room is short, and say where to carry on.
      let out = '', last = from - 1;
      for (; last < to; last++) { const l = `${last + 1}\t${lines[last].slice(0, 400)}\n`; if (out && out.length + l.length > maxChars) break; out += l; }
      return out.trimEnd() + (last < lines.length ? `\n[lines ${from}-${last} of ${lines.length}; continue with start_line ${last + 1}, or search for what you need]` : '');
    }
    case 'edit_file': {
      const { real, rel } = safePath(repo, a.path);
      const text = fs.readFileSync(real, 'utf8');
      const old = a.old_text ?? '';
      const count = old ? text.split(old).length - 1 : 0;
      if (count !== 1) throw new Error(count ? `old_text appears ${count} times. Include more surrounding lines.` : 'old_text was not found. Read the file again and copy the text exactly, without line numbers.');
      fs.writeFileSync(real, text.replace(old, () => a.new_text ?? ''));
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
