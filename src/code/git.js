import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { exec } from '../exec.js';
import { runIn } from '../sandbox.js';
import { changeText } from '../rewrite.js';
import { clip } from '../tools.js';
import { leaving, needOnline, online } from './policy.js';
import { needsLogin, who } from './hub.js';

// Git for the project folder: what the Git panel, the typed commands and the model's git tool all use. It runs outside the
// sandbox, because pushing needs the person's sign-in, so only fixed commands are made here, never one the model wrote.
// Hooks of the project are off, except that the checks before a commit run inside the sandbox.
const GH = process.env.PATCHLING_GH || 'gh';
const ways = () => (process.env.NODE_TEST_CONTEXT ? 'https:ssh:file' : 'https:ssh'); // code only travels encrypted
let ssh; // the person's own ssh command, but one that never waits for an answer nobody can give
const sshOf = async () => (ssh ??= `${(await exec('git', ['config', '--global', 'core.sshCommand'], { timeout: 5000 })).stdout.trim() || 'ssh'} -oBatchMode=yes -oConnectTimeout=20`);
const lines = (s) => s.split('\n').filter(Boolean);

const going = new Set(); leaving.add(() => { for (const a of going) a.abort(); }); // when the internet is blocked
const actOf = (args) => args.find((a, i) => a !== '-c' && args[i - 1] !== '-c');
async function raw(cwd, args, { net = false, signal, timeout = 60000, host = '' } = {}) {
  const set = ['core.hooksPath=/dev/null', 'core.fsmonitor=false', 'core.quotePath=false', 'color.ui=false', 'advice.detachedHead=false'], env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_EDITOR: 'true', LC_ALL: 'C', GIT_ALLOW_PROTOCOL: ways() };
  if (actOf(args) !== 'stash' || args.some((a) => a.startsWith('--pathspec-from-file='))) env.GIT_LITERAL_PATHSPECS = '1'; // names are names, not patterns; but a stash of everything uses a pattern itself
  const stop = new AbortController(), end = () => stop.abort(); signal?.addEventListener('abort', end); if (signal?.aborted) end();
  try {
    if (net) {
      needOnline(); going.add(stop); env.GIT_SSH_COMMAND = await sshOf();
      // Signed in to this host with GitHub's own tool: then only that one is asked, and only for this host. Any other host uses what the person set up in git.
      if (host && (await who(host)).user) set.push(`credential.https://${host}.helper=`, `credential.https://${host}.helper=!${GH} auth git-credential`);
      if (stop.signal.aborted) throw new Error('stopped');
    }
    const r = await exec('git', [...set.flatMap((s) => ['-c', s]), ...args], { cwd, env, timeout, signal: stop.signal });
    if (signal?.aborted) throw new Error('stopped'); if (net) needOnline(); return r;
  } finally { going.delete(stop); signal?.removeEventListener('abort', end); }
}
async function git(cwd, args, o) { const r = await raw(cwd, args, o); if (r.code !== 0) throw new Error(plain(r, actOf(args), o?.host)); return r.stdout; }
// What git says, in words that help.
export function plain(r, what = '', host = '') {
  const t = String(r.out || '').replace(/(https?:\/\/)[^\s/@]+@/g, '$1'); if (r.timedOut) return 'That took too long, so it was stopped.';
  if (/non-fast-forward|fetch first|\[rejected\]|stale info/.test(t)) return 'There are newer commits online. Pull first, then push again.';
  if (/protected branch|GH006|GH013|pre-receive hook declined/.test(t)) return `The server does not take a push to this branch. Push another branch and open a pull request.\n${clip(t.trim(), 500)}`;
  if (/could not read (Username|Password)|Authentication failed|terminal prompts disabled|Invalid username|HTTP 401|error: 401/i.test(t)) return needsLogin(host);
  if (/Repository not found|HTTP 403|error: 403|does not appear to be a git repository|not found$/im.test(t) && ['push', 'fetch', 'clone', 'ls-remote'].includes(what)) return `The repository was not found, or you may not ${what === 'push' ? 'change' : 'open'} it with this account.`;
  if (/Host key verification failed|Permission denied \(publickey/.test(t)) return 'The server did not accept your SSH key. Connect to it once in Terminal, or use an https address.';
  if (/Could not resolve host|unable to access|Connection (timed out|refused|reset)|Operation timed out|early EOF/i.test(t)) return 'The server could not be reached. Is this Mac online?';
  if (/transport '.*' not allowed/.test(t)) return 'Only https and ssh addresses can be used, because code only travels encrypted.';
  if (/would be overwritten by|Please commit your changes or stash them/.test(t)) return `Some files have changes that would be lost. Commit them or put them aside first.\n${clip(lines(t).filter((l) => /^\t/.test(l)).map((l) => l.trim()).join('\n'), 600)}`.trim();
  if (/index\.lock/.test(t)) return 'Another git command is still running in this folder. Try again in a moment.';
  if (/not fully merged/.test(t)) return 'That branch has commits that are nowhere else, so it was not deleted.';
  return clip(t.replace(/^(fatal|error|hint): ?/gm, '').trim(), 600) || `git ${what} did not work.`;
}

// One thing at a time in each repository, so the panel and the model do not get in each other's way.
const line = new Map();
function inTurn(key, work) { const p = (line.get(key) || Promise.resolve()).catch(() => {}).then(work); line.set(key, p); p.catch(() => {}).finally(() => { if (line.get(key) === p) line.delete(key); }); return p; }
export async function rootOf(folder) { const r = await raw(folder, ['rev-parse', '--show-toplevel']); return r.code === 0 ? r.stdout.trim() : ''; }
const must = async (folder) => { const r = await rootOf(folder); if (!r) throw new Error('This folder does not use git yet.'); return r; };

// ---- Names and addresses

export async function goodBranch(folder, name) {
  name = String(name || '').trim(); if (!name || name.startsWith('-') || name === 'HEAD' || (await raw(folder, ['check-ref-format', '--branch', name])).stdout.trim() !== name) throw new Error('That cannot be the name of a branch. Use letters, numbers and dashes, such as fix-login.'); return name;
}
// Which site and repository an address points at. Knows https and both ways to write ssh.
export function parse(url) {
  const u = String(url || '').trim(), m = u.match(/^https:\/\/(?:[^/@\s]+@)?([\w.-]+(?::\d+)?)\/([^\s?#]+?)(?:\.git)?\/?$/) || u.match(/^ssh:\/\/(?:[\w.-]+@)?([\w.-]+)(?::\d+)?\/([^\s?#]+?)(?:\.git)?\/?$/) || u.match(/^(?:[\w.-]+@)([\w.-]+):(?!\/)([^\s?#]+?)(?:\.git)?\/?$/);
  return m && !m[2].split('/').includes('..') && !u.startsWith('-') ? { host: m[1].toLowerCase(), repo: m[2] } : null;
}
export const noSecret = (url) => String(url || '').replace(/^(https?:\/\/)[^/@]*@/, '$1');
async function remotesOf(root) { const names = lines((await raw(root, ['remote'])).stdout); return Promise.all(names.map(async (name) => { const url = (await raw(root, ['remote', 'get-url', '--push', name])).stdout.trim(); return { name, url: noSecret(url), ...(parse(url) || { host: '', repo: '' }) }; })); }
const mainRemote = (all, up = '') => all.find((r) => up.startsWith(`${r.name}/`)) || all.find((r) => r.name === 'origin') || all[0] || null;
export async function defaultOf(root, remote) {
  if (remote) { const r = (await raw(root, ['symbolic-ref', '--short', `refs/remotes/${remote}/HEAD`])).stdout.trim(); if (r.startsWith(`${remote}/`)) return r.slice(remote.length + 1); }
  for (const b of ['main', 'master', 'trunk']) if ((await raw(root, ['rev-parse', '-q', '--verify', remote ? `refs/remotes/${remote}/${b}` : `refs/heads/${b}`])).code === 0) return b; return '';
}
export const isMain = (branch, main) => branch === main || /^(main|master|trunk|production|release)$/.test(branch);

// ---- How things stand

const KIND = { M: 'changed', A: 'new', D: 'deleted', T: 'changed', '?': 'new', U: 'conflict' };
export async function status(folder) {
  const root = await rootOf(folder); if (!root) return { uses: false };
  const [r, remotes] = [await raw(folder, ['status', '--porcelain=v2', '--branch', '--no-renames', '-uall', '-z', '--ignore-submodules=dirty']), await remotesOf(root)]; if (r.code) throw new Error(plain(r, 'status'));
  const s = { uses: true, root, branch: '', first: false, upstream: '', ahead: 0, behind: 0, files: [], outside: 0, remotes }, below = path.relative(root, fs.realpathSync(folder));
  let ab = false; for (const l of r.stdout.split('\0')) {
    if (l.startsWith('# branch.head ')) s.branch = l.slice(14) === '(detached)' ? '' : l.slice(14); else if (l === '# branch.oid (initial)') s.first = true; else if (l.startsWith('# branch.upstream ')) s.upstream = l.slice(18);
    else if (l.startsWith('# branch.ab ') && (ab = true)) [s.ahead, s.behind] = l.slice(12).split(' ').map((n) => Math.abs(+n));
    else if (/^[1u?] /.test(l)) {
      const file = l[0] === '?' ? l.slice(2) : l.split(' ').slice(l[0] === 'u' ? 10 : 8).join(' '), xy = l.split(' ')[1]; if (below && !file.startsWith(`${below}/`)) { s.outside++; continue; }
      s.files.push({ path: file, kind: l[0] === 'u' ? 'conflict' : KIND[l[0] === '?' ? '?' : xy.includes('D') && !fs.existsSync(path.join(root, file)) ? 'D' : xy[0] === 'A' ? 'A' : 'M'], secret: (l[0] === '?' || xy[0] === 'A') && SECRET.test(file) });
    }
  }
  if (!ab) s.upstream = ''; // it names a branch that is not online, as after cloning an empty repository
  const dir = (await raw(root, ['rev-parse', '--absolute-git-dir'])).stdout.trim(), has = (f) => fs.existsSync(path.join(dir, f));
  s.busyWith = has('MERGE_HEAD') ? 'merge' : has('rebase-merge') || has('rebase-apply') ? 'rebase' : has('CHERRY_PICK_HEAD') ? 'cherry-pick' : has('REVERT_HEAD') ? 'revert' : '';
  s.remote = mainRemote(remotes, s.upstream); s.main = await defaultOf(root, s.remote?.name); s.aside = lines((await raw(root, ['stash', 'list', '--format=%gs'])).stdout).length;
  // Without a branch online to compare with, all that is nowhere online still has to be pushed.
  if (!s.first && !s.upstream && s.remote) s.ahead = +(await raw(root, ['rev-list', '--count', 'HEAD', '--not', `--remotes=${s.remote.name}`])).stdout.trim() || 0;
  return s;
}
export async function branches(folder) {
  const root = await must(folder), out = lines((await raw(root, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%09%(committerdate:unix)', 'refs/heads', 'refs/remotes'])).stdout).map((l) => l.split('\t')), here = out.filter(([r]) => r.startsWith('refs/heads/')).map(([r]) => r.slice(11));
  return { here, online: [...new Set(out.filter(([r]) => r.startsWith('refs/remotes/') && !r.endsWith('/HEAD')).map(([r]) => r.slice(13).split('/').slice(1).join('/')))].filter((b) => !here.includes(b)).slice(0, 200) };
}
export async function log(folder, n = 30, ref = 'HEAD') {
  const root = await must(folder), r = await raw(root, ['log', `-${Math.min(100, Math.max(1, n | 0))}`, '--format=%h%x1f%s%x1f%an%x1f%ct%x1f%D%x1e', ref, '--']); if (r.code) return [];
  const up = new Set(lines((await raw(root, ['rev-list', '--abbrev-commit', '-200', ref, '--not', '--remotes', '--'])).stdout));
  return r.stdout.split('\x1e').map((x) => x.trim().split('\x1f')).filter((x) => x.length === 5).map(([id, text, by, at]) => ({ id, text, by, at: +at, here: up.has(id) }));
}
const textOf = async (root, rev, file) => { const r = await raw(root, ['cat-file', 'blob', `${rev}:${file}`]); return r.code === 0 ? r.stdout : ''; };
// The change to one file, in the form the chat shows changes in.
export async function diffOf(folder, file) {
  const s = await status(folder), f = s.files?.find((x) => x.path === file); if (!f) throw new Error('That file has no changes any more.');
  const real = path.join(s.root, file); let now = ''; try { const st = fs.lstatSync(real); if (st.isFile()) { if (st.size > 2e6) return { text: '', note: 'This file is too large to show.' }; now = fs.readFileSync(real, 'utf8'); } } catch {}
  const old = await textOf(s.root, 'HEAD', file); if ((old + now).includes('\0')) return { text: '', note: 'This file is not text, so its change cannot be shown.' };
  return { text: old === now ? '' : clip(changeText(file, 1, old, now), 60000), note: old === now ? 'Only its settings changed, or it is empty.' : '' };
}
// One commit in full, for the panel and the model.
export async function show(folder, id) { if (!/^[0-9a-f]{4,40}$/.test(id)) throw new Error('That is not a commit.'); return clip(await git(await must(folder), ['show', '--no-ext-diff', '--no-textconv', '--stat', '--patch', '--format=%h %s%n%an, %ad%n%n%b', '--date=short', id, '--']), 40000); }
export async function diffText(folder, ref = '', ok = () => true) {
  const s = await status(folder); if (!s.uses) throw new Error('This folder does not use git yet.'); if (ref) { await goodBranch(folder, ref); const how = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames'], names = (await git(s.root, [...how, '--name-only', '-z', `${ref}...HEAD`, '--'])).split('\0').filter((f) => f && ok(f)).slice(0, 300); return names.length ? git(s.root, [...how, '--stat', '--patch', `${ref}...HEAD`, '--', ...names]) : 'There is no difference.'; }
  const out = []; for (const f of s.files.filter((x) => ok(x.path)).slice(0, 60)) { const d = await diffOf(folder, f.path); out.push(`${f.path} (${f.kind})\n${d.text || d.note}`); } return out.join('\n\n');
}

// ---- Changing things

// Files that often hold passwords or keys. They are left out of a commit unless the person picks them.
const SECRET = /(^|\/)(\.env(\.(?!example|sample|template|dist)[\w.-]+)?|\.npmrc|\.netrc|\.pypirc|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|service[-_]?account[\w-]*\.json|[^/]+\.(pem|p12|pfx|key|keystore|jks|mobileprovision))$/i;
async function person(root) {
  const get = async (k) => (await raw(root, ['config', k])).stdout.trim(); if ((await get('user.name')) && (await get('user.email'))) return [];
  const u = online() ? await who('github.com') : {}; if (!u.user) throw new Error('Git does not know your name yet. Sign in to GitHub, or run this in Terminal:\ngit config --global user.name "Your Name"\ngit config --global user.email "you@example.com"');
  return ['-c', `user.name=${u.name || u.user}`, '-c', `user.email=${u.id}+${u.user}@users.noreply.github.com`]; // links to the account and keeps the real address private
}
const list = async (files, work) => { const f = path.join(os.tmpdir(), `patchling-${crypto.randomUUID()}`); fs.writeFileSync(f, files.join('\0'), { mode: 0o600 }); try { return await work([`--pathspec-from-file=${f}`, '--pathspec-file-nul']); } finally { fs.rmSync(f, { force: true }); } };
const marked = (f) => { try { return fs.statSync(f).size < 5e6 && /^<{7} [^]*^={7}$[^]*^>{7} /m.test(fs.readFileSync(f, 'utf8').replace(/\r/g, '')); } catch { return false; } };

export const init = (folder) => inTurn(folder, async () => { if (await rootOf(folder)) throw new Error('This folder uses git already.'); await git(folder, ['init', '-q', '-b', 'main']); return { text: 'This folder uses git now.' }; });
// `files` are the ones the person picked. Without them all changes go in, except what looks like a secret.
export async function commit(folder, message, { files, tmp, signal } = {}) {
  const root = await must(folder); return inTurn(root, async () => {
    message = String(message || '').trim(); if (!message) throw new Error('Write what this commit changes.');
    const s = await status(folder), left = files ? [] : s.files.filter((f) => f.secret).map((f) => f.path), want = files ? s.files.filter((f) => files.includes(f.path)) : s.files.filter((f) => !f.secret), names = want.map((f) => f.path);
    if (files) { const gone = files.filter((f) => !names.includes(f)); if (gone.length) throw new Error(`Nothing changed in ${gone.slice(0, 5).join(', ')}.`); }
    if (['rebase', 'cherry-pick', 'revert'].includes(s.busyWith)) throw new Error(`A ${s.busyWith} is under way in this folder. Finish it in Terminal first.`);
    const merging = s.busyWith === 'merge'; if (!names.length && !merging) throw new Error(left.length ? `Nothing was committed, because ${left.join(', ')} may hold secrets. Add it to .gitignore, or pick it yourself in the Git panel.` : 'There is nothing to commit.');
    const open = s.files.filter((f) => f.kind === 'conflict' && marked(path.join(root, f.path))).map((f) => f.path); if (open.length) throw new Error(`These files still have both versions in them: ${open.join(', ')}. Keep the right lines and remove the marks <<<<<<<, ======= and >>>>>>> first.`);
    if (merging && s.files.some((f) => f.kind === 'conflict' && !names.includes(f.path))) throw new Error('A merge is committed as a whole. Pick all files.');
    const who = await person(root), f = path.join(os.tmpdir(), `patchling-${crypto.randomUUID()}`); fs.writeFileSync(f, `${message}\n`, { mode: 0o600 });
    try {
      if (names.length) await list(names, (from) => git(root, ['add', '-A', ...from], { signal }));
      if (tmp) await checks(root, tmp, message, signal);
      if (merging) await git(root, [...who, 'commit', '-q', '-F', f, '--cleanup=whitespace'], { signal, timeout: 120000 }); else await list(names, (from) => git(root, [...who, 'commit', '-q', '-F', f, '--cleanup=whitespace', '--only', ...from], { signal, timeout: 120000 }));
    } finally { fs.rmSync(f, { force: true }); }
    const [c] = await log(folder, 1); return { text: `Committed ${names.length === 1 ? names[0] : `${names.length} files`} as ${c.id}.${left.length ? ` Left out ${left.join(', ')}, because it may hold secrets.` : ''}`, id: c.id };
  });
}
// The project's own checks before a commit. They are code of the project, so they run in the sandbox like everything else of it.
async function checks(root, tmp, message, signal) {
  const own = (await raw(root, ['config', 'core.hooksPath'])).stdout, dir = lines((await exec('git', ['rev-parse', '--git-path', 'hooks'], { cwd: root, env: { ...process.env, GIT_CONFIG_COUNT: '0' } })).stdout)[0] || ''; if (!own && !dir) return;
  const at = path.resolve(root, dir), has = (h) => { try { return !!(fs.statSync(path.join(at, h)).mode & 0o111); } catch { return false; } };
  for (const h of ['pre-commit', 'commit-msg'].filter(has)) {
    let arg = ''; if (h === 'commit-msg') { fs.mkdirSync(tmp, { recursive: true }); fs.writeFileSync(path.join(tmp, 'message'), `${message}\n`); arg = ' -- "$PATCHLING_MESSAGE"'; }
    const r = await runIn(root, tmp, `git hook run ${h}${arg}`, { git: true, timeout: 300000, signal, extra: { PATCHLING_MESSAGE: path.join(tmp, 'message') } }); if (r.aborted) throw new Error('stopped');
    if (r.code) throw new Error(`The project's own check before a commit (${h}) said no, so nothing was committed:\n${clip(r.out.trim(), 2500) || `It ended with code ${r.code}.`}`);
  }
}
const calm = (s) => { if (s.busyWith) throw new Error(`A ${s.busyWith} is not finished yet. ${s.busyWith === 'merge' ? 'Commit it, or call it off first.' : 'Finish it in Terminal first.'}`); };
export async function branch(folder, name) {
  const root = await must(folder); return inTurn(root, async () => {
    name = await goodBranch(folder, name); const s = await status(folder), all = await branches(folder); calm(s); if (name === s.branch) return { text: `Already on ${name}.` };
    if (all.here.includes(name)) await git(root, ['switch', '-q', name]); else if (all.online.includes(name) && s.remote && (await raw(root, ['rev-parse', '-q', '--verify', `refs/remotes/${s.remote.name}/${name}`])).code === 0) await git(root, ['switch', '-q', '-c', name, '--track', `${s.remote.name}/${name}`]);
    else { await git(root, ['switch', '-q', '--no-track', '-c', name]); return { text: `Made the branch ${name}, and switched to it.`, made: true }; }
    return { text: `Switched to ${name}.` };
  });
}
export async function dropBranch(folder, name) { const root = await must(folder); return inTurn(root, async () => { name = await goodBranch(folder, name); if (name === (await status(folder)).branch) throw new Error('You are on that branch. Switch to another one first.'); await git(root, ['branch', '-d', name]); return { text: `Deleted the branch ${name} on this Mac.` }; }); }
async function mergeIn(folder, s, ref, name, { apart = false } = {}) {
  const before = (await raw(s.root, ['rev-parse', 'HEAD'])).stdout, who = await person(s.root), r = await raw(s.root, [...who, 'merge', '--no-edit', ...(apart ? ['--allow-unrelated-histories'] : []), ref], { timeout: 120000 }), now = await status(folder), bad = now.files.filter((f) => f.kind === 'conflict').map((f) => f.path);
  if (bad.length) return { text: `${name} and ${s.branch} both changed the same lines of ${bad.join(', ')}. Those files now have both versions in them, between <<<<<<< and >>>>>>>. Keep the right lines, remove the marks, and commit to finish the merge.`, conflicts: bad };
  if (now.busyWith === 'merge' && r.code) { await raw(s.root, ['merge', '--abort']); throw new Error(plain(r, 'merge')); } if (r.code) throw new Error(plain(r, 'merge'));
  return { text: before === (await raw(s.root, ['rev-parse', 'HEAD'])).stdout ? `${s.branch} already has everything from ${name}.` : `Merged ${name} into ${s.branch}.` };
}
export async function merge(folder, name) {
  const root = await must(folder); return inTurn(root, async () => {
    name = await goodBranch(folder, name); const s = await status(folder), all = await branches(folder); calm(s); if (!s.branch) throw new Error('You are not on a branch.'); if (name === s.branch) throw new Error('That is the branch you are on.');
    if (!all.here.includes(name) && !all.online.includes(name)) throw new Error(`There is no branch ${name}.`); return mergeIn(folder, s, all.here.includes(name) ? `refs/heads/${name}` : `refs/remotes/${s.remote.name}/${name}`, name);
  });
}
export async function abort(folder) { const root = await must(folder); return inTurn(root, async () => { if ((await status(folder)).busyWith !== 'merge') throw new Error('There is no merge to call off.'); await git(root, ['merge', '--abort']); return { text: 'The merge was called off. The files are as they were before it.' }; }); }
export async function aside(folder) { const root = await must(folder); return inTurn(root, async () => { const s = await status(folder); calm(s); if (s.first) throw new Error('Make a first commit before you put changes aside.'); if (!s.files.length) throw new Error('There are no changes to put aside.'); await git(root, [...await person(root), 'stash', 'push', '-q', '-u']); return { text: 'Your changes are put aside. Bring them back whenever you want.' }; }); }
export async function back(folder) {
  const root = await must(folder); return inTurn(root, async () => {
    const s = await status(folder); calm(s); if (!s.aside) throw new Error('Nothing was put aside.'); const r = await raw(root, ['stash', 'pop', '-q']), bad = (await status(folder)).files.filter((f) => f.kind === 'conflict').map((f) => f.path);
    if (bad.length) return { text: `The changes are back, but ${bad.join(', ')} changed in the meantime too. Keep the right lines there. The changes also stay put aside, to be safe.`, conflicts: bad }; if (r.code) throw new Error(plain(r, 'stash')); return { text: 'Your changes are back.' };
  });
}
// Puts files back to the last commit. What is thrown away goes to a stash first, so a mistake is not the end of it.
export async function discard(folder, files) {
  const root = await must(folder); return inTurn(root, async () => {
    const s = await status(folder); calm(s); if (s.first) throw new Error('There is no commit yet to go back to.'); const want = s.files.filter((f) => files.includes(f.path)).map((f) => f.path); if (!want.length) throw new Error('Those files have no changes any more.');
    await list(want, async (from) => git(root, [...await person(root), 'stash', 'push', '-q', '-u', '-m', 'Thrown away in Patchling Code', ...from])); return { text: `${want.length === 1 ? `${want[0]} is` : `${want.length} files are`} as in the last commit. The changes are put aside, in case you want them back.` };
  });
}

// ---- Online

const target = (s) => { if (!s.uses) throw new Error('This folder does not use git yet.'); if (!s.remote) throw new Error('This project is not connected to a repository online yet. Connect it in the Git panel.'); if (!s.branch) throw new Error('You are not on a branch. Make one first.'); return s.remote; };
export async function fetchNow(folder, signal) { const s = await status(folder); if (!s.uses || !s.remote) return s; return inTurn(s.root, async () => { await git(s.root, ['fetch', '-q', '--prune', '--no-recurse-submodules', s.remote.name], { net: true, host: s.remote.host, signal, timeout: 300000 }); await raw(s.root, ['remote', 'set-head', s.remote.name, '-a'], { net: true, host: s.remote.host, timeout: 30000 }); return status(folder); }); }
export async function pull(folder, signal) {
  const s = await fetchNow(folder, signal), r = target(s); calm(s);
  return inTurn(s.root, async () => { const up = s.upstream || `${r.name}/${s.branch}`; if ((await raw(s.root, ['rev-parse', '-q', '--verify', `refs/remotes/${up}`])).code) throw new Error(`${s.branch} is not online yet, so there is nothing to pull.`); if (s.upstream && !s.behind) return { text: 'Already up to date.' };
    if (s.first) { await git(s.root, ['merge', '-q', '--ff-only', `refs/remotes/${up}`]); return { text: `Pulled ${up}.` }; } // A project that was connected to a repository with a first file in it, such as a README, shares no commit with it yet.
    const apart = (await raw(s.root, ['merge-base', 'HEAD', `refs/remotes/${up}`])).code === 1 && (await raw(s.root, ['rev-parse', '--is-shallow-repository'])).stdout.trim() === 'false', m = await mergeIn(folder, s, `refs/remotes/${up}`, up, { apart }); return m.conflicts ? m : { text: s.behind ? `Pulled ${s.behind} commit${s.behind > 1 ? 's' : ''}.` : m.text }; });
}
// Whether nothing was ever pushed there. Asked online, so an old copy of what is there does not count.
export async function isEmpty(folder) { const s = await status(folder), r = target(s); return !(await git(s.root, ['ls-remote', '--heads', r.name], { net: true, host: r.host, timeout: 30000 })).trim(); }
// A project that starts with git: what never belongs in it is named first, so it does not go along by accident.
export function ignore(folder) {
  const has = (f) => fs.existsSync(path.join(folder, f)), l = ['.DS_Store', '.env', '.env.*', '!.env.example', 'node_modules/', '__pycache__/', '.venv/', has('venv/pyvenv.cfg') && 'venv/', has('Cargo.toml') && 'target/', has('Package.swift') && '.build/'].filter(Boolean);
  try { fs.writeFileSync(path.join(folder, '.gitignore'), `${l.join('\n')}\n`, { flag: 'wx' }); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; }
}
// What should not go online, before anything does: files GitHub refuses for their size, and what looks like a password or key.
// All commits count, because deleting a file later does not take it out of the older ones.
const KEYS = '-----BEGIN ([A-Z]+ )?PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60}|AKIA[0-9A-Z]{16}|sk-ant-[A-Za-z0-9_-]{30}|xox[bap]-[0-9A-Za-z-]{20}|AIza[0-9A-Za-z_-]{35}', MOST = 100 * 1024 * 1024;
export async function beforeSharing(folder) {
  const s = await status(folder), big = s.files.filter((f) => { try { return fs.statSync(path.join(s.root, f.path)).size > MOST; } catch { return false; } }).map((f) => f.path), secret = new Set(); if (s.first) return { big, secret: [] };
  const omitted = lines(await git(s.root, ['rev-list', '--objects', `--filter=blob:limit=${MOST + 1}`, '--filter-print-omitted', 'HEAD'], { timeout: 300000 })).filter((l) => l[0] === '~').map((l) => l.slice(1));
  if (omitted.length) for (const l of lines(await git(s.root, ['rev-list', '--objects', 'HEAD'], { timeout: 300000 }))) if (omitted.includes(l.split(' ')[0])) big.push(l.slice(l.indexOf(' ') + 1));
  for (const f of (await git(s.root, ['log', '--diff-filter=A', '--no-renames', '--name-only', '--format=', '-z', 'HEAD', '--'], { timeout: 120000 })).split('\0').map((f) => f.trim())) if (f && SECRET.test(f)) secret.add(f);
  const r = await raw(s.root, ['grep', '-lIzE', '-e', KEYS, 'HEAD', '--'], { timeout: 120000 }); if (r.code > 1) throw new Error(plain(r, 'grep')); for (const f of r.stdout.split('\0')) if (f) secret.add(f.replace(/^HEAD:/, ''));
  return { big: [...new Set(big)], secret: [...secret] };
}
// Always to a branch of the same name, and never by force.
export async function push(folder, signal) {
  const s = await status(folder), r = target(s); if (s.first) throw new Error('There is no commit to push yet.');
  return inTurn(s.root, async () => {
    const got = await raw(s.root, ['push', '-u', '--no-follow-tags', '--recurse-submodules=no', r.name, `refs/heads/${s.branch}:refs/heads/${s.branch}`], { net: true, host: r.host, signal, timeout: 900000 }); if (got.code) throw new Error(plain(got, 'push', r.host));
    if (!(await defaultOf(s.root, r.name))) await raw(s.root, ['remote', 'set-head', r.name, '-a'], { net: true, host: r.host, timeout: 30000 });
    const link = r.host && got.out.match(new RegExp(`https://${r.host.replace(/\./g, '\\.')}/\\S+`))?.[0] || ''; // other sites answer with where to open a merge request
    return { text: /Everything up-to-date/.test(got.out) ? `${s.branch} was already online.` : `Pushed ${s.branch} to ${r.repo || r.name}.`, link };
  });
}
// Connects the folder to a repository online. An address that was there before is only replaced when the person says so.
export async function connect(folder, url, replace = false) {
  const root = await must(folder); if (!parse(url) && !(process.env.NODE_TEST_CONTEXT && url.startsWith('/'))) throw new Error('That is not an address of a repository. It looks like https://github.com/you/project.');
  return inTurn(root, async () => { const s = await status(folder), was = s.remotes.find((r) => r.name === 'origin'); if (was && was.url === url) return; if (was && !replace) throw new Error(`This project is already connected to ${was.repo || was.url}.`); if (was) { await git(root, ['remote', 'remove', 'origin']); } await git(root, ['remote', 'add', 'origin', url]); });
}
export async function clone(url, into, name, signal) {
  const p = parse(url); if (!p && !(process.env.NODE_TEST_CONTEXT && url.startsWith('/'))) throw new Error('That is not an address of a repository. It looks like https://github.com/you/project.');
  let dir; try { dir = fs.realpathSync(into); } catch { throw new Error('The folder to put it in does not exist.'); } name = String(name || (p?.repo || url).split('/').at(-1)); if (!/^[\w.-]+$/.test(name) || /^\.+$/.test(name) || name.startsWith('-')) throw new Error('That name cannot be used for a folder.');
  const to = path.join(dir, name); if (fs.existsSync(to)) throw new Error(`There is already a folder ${name} there.`);
  try { await git(dir, ['clone', '-q', '--no-recurse-submodules', '--', url, to], { net: true, host: p?.host, signal, timeout: 3600000 }); } catch (e) { fs.rmSync(to, { recursive: true, force: true }); throw e; } return to;
}
