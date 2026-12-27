import fs from 'node:fs';
import path from 'node:path';
import { exec } from './exec.js';

const GH = process.env.PATCHLING_GH || 'gh';
const BASE = process.env.PATCHLING_GIT_BASE || 'https://github.com/';
export const validRepo = (r) => /^[\w.-]+\/[\w.-]+$/.test(r) && !r.includes('..');

async function gh(args, signal) {
  const r = await exec(GH, args, { timeout: 60000, signal, env: { ...process.env, GH_PROMPT_DISABLED: '1' } });
  if (r.code !== 0) {
    const e = new Error(/401|Bad credentials|auth login/i.test(r.out) ? 'Sign in to GitHub to see your repositories.' : r.out.trim().slice(0, 400) || 'gh failed');
    e.auth = /^Sign in/.test(e.message); throw e;
  }
  return r.stdout;
}
// Hooks are off and credentials come only from gh, so nothing in a repo can run on the host.
export async function git(cwd, args, { signal, timeout = 300000 } = {}) {
  const r = await exec('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'commit.gpgsign=false', '-c', 'credential.helper=', '-c', `credential.helper=!${GH} auth git-credential`, ...args],
    { cwd, signal, timeout, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  if (r.code !== 0) throw new Error(`git ${args[0]} failed: ${r.out.trim().slice(0, 400)}`);
  return r.stdout;
}

export const listRepos = async () => JSON.parse(await gh(['repo', 'list', '--limit', '200', '--no-archived', '--json', 'nameWithOwner,isPrivate,issues,pushedAt']))
  .map((r) => ({ name: r.nameWithOwner, private: r.isPrivate, issues: r.issues.totalCount, pushed: r.pushedAt }));
export const listIssues = async (repo, label) => JSON.parse(await gh(['issue', 'list', '-R', repo, '--state', 'open', '--limit', '100', ...(label ? ['--label', label] : []), '--json', 'number,title,labels,createdAt,author']));

export async function getIssue(repo, number, signal) {
  const i = JSON.parse(await gh(['issue', 'view', String(number), '-R', repo, '--json', 'number,title,body,url,comments'], signal));
  const trusted = (i.comments || []).filter((c) => ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(c.authorAssociation));
  return { number: i.number, title: i.title, body: i.body, url: i.url, comments: trusted.slice(-5).map((c) => c.body).join('\n---\n') };
}
export async function clone(repo, dir, signal) {
  await git(path.dirname(dir), ['clone', '--quiet', '--depth', '1', '--no-recurse-submodules', `${BASE}${repo}${BASE.startsWith('https:') ? '.git' : ''}`, dir], { signal, timeout: 600000 });
  return (await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
}
export async function openDraftPR(repo, dir, { base, branch, title, body, issue }) {
  await git(dir, ['checkout', '-q', '-B', branch]);
  if (await git(dir, ['diff', '--cached', '--name-only'])) await git(dir, ['commit', '-q', '-m', `${title}\n\nFixes #${issue}`]);
  await git(dir, ['push', '-q', '-u', 'origin', branch]);
  const f = path.join(path.dirname(dir), 'pr.md');
  fs.writeFileSync(f, body);
  return (await gh(['pr', 'create', '-R', repo, '--draft', '--base', base, '--head', branch, '--title', title, '--body-file', f])).trim().split('\n').pop();
}
export async function prState(url) { return JSON.parse(await gh(['pr', 'view', url, '--json', 'state'])).state.toLowerCase(); }
// False once the commit exists, e.g. when a push failed and the user retries.
export const stillStaged = async (dir) => !(await git(dir, ['log', '-1', '--format=%D'])).includes('patchling/');
