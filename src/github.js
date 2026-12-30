import fs from 'node:fs';
import path from 'node:path';
import { exec } from './exec.js';
import { refusesAI, RULES } from './report.js';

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
// Commits carry the signed-in person's GitHub identity, so the work shows up as theirs.
// The noreply address always links to the account and keeps their real email private.
let person;
export async function me() {
  if (!person) { const u = JSON.parse(await gh(['api', 'user'])); person = { login: u.login, name: u.name || u.login, email: `${u.id}+${u.login}@users.noreply.github.com` }; }
  return person;
}
export async function repoInfo(repo) {
  const r = JSON.parse(await gh(['repo', 'view', repo, '--json', 'viewerPermission,diskUsage,isArchived,visibility']));
  return { canPush: ['ADMIN', 'MAINTAIN', 'WRITE'].includes(r.viewerPermission), sizeMB: (r.diskUsage || 0) / 1024, archived: !!r.isArchived, open: /^public$/i.test(r.visibility || '') };
}
const pick = (list) => list[Math.floor(Math.random() * list.length)];
// A random open issue: from one repository, from the person's own, or from a public project that
// asked for help with a bug ("good first issue" and "bug", nobody assigned, no pull request yet).
// Requests for tests, documents or features have no broken code to find, so they are left out.
export const notABug = (title) => /^\W*(tests?|docs?|documentation|readme|feat(ure)?( request)?|chore|refactor|ci|build|style|perf|add|create|write|implement|support|proposal|rfc|question|epic|translate|finish|remaining|migrate|upgrade|bump|rename|convert)\b|\band add\b|\b(add|missing|needs?|write) (more |unit |regression |a )*(tests?|docs|documentation|translations?)\b/i.test(title);
// For an issue someone chose themselves: a short request to add one small thing is fine. Only work that is
// not code, or that is too big for small pieces, is turned away. Returns the reason, or nothing.
export function tooMuch({ title = '', body = '' }) {
  if (/^\W*(tests?|docs?|documentation|readme|chore|ci|style|proposal|rfc|question|epic|roadmap|translate)\b|\b(add|write|missing|needs?) (more |unit |regression |a )*(tests?|docs|documentation|translations?)\b/i.test(title) && !/^\W*(fix|bug)/i.test(title)) return 'It asks for tests, documents or planning, not a change to how the code works.';
  if (/\b(rewrite|redesign|migrate|port) (the|to|from|whole|entire|everything)\b/i.test(title)) return 'It asks for a large rework.';
  const steps = (body.match(/^\s*[-*] \[ \]/gm) || []).length;
  if (notABug(title) && (body.length > 3500 || steps > 8)) return 'It asks for something new that is too big for small pieces of code.';
  return '';
}
// Something that has to be built is not a bug fix, whatever its title says.
export const wantsMore = (i) => notABug(i.title) || (i.labels || []).some((l) => /enhancement|feature|documentation|\bdocs?\b|\btests?\b|testing|refactor|chore|epic|question|discussion|proposal/i.test(l.name || l))
  || /^#+\s*(feature request|user story|proposed feature|is your feature request|describe the feature)/im.test(i.body || '');
const installed = (tool) => (process.env.PATH || '').split(':').some((d) => d && fs.existsSync(path.join(d, tool)));
// A fix is only worth something if the project's own tests can check it on this computer.
export function canTest(pkg, has = installed) {
  const t = pkg?.scripts?.test || '', manager = String(pkg?.packageManager || '').match(/^(pnpm|yarn|bun)\b/)?.[1];
  if (manager && !has(manager)) return false; // it installs the project, so without it nothing runs
  return !!t && !/no test specified/.test(t) && [...t.matchAll(/(?:^|&&|\|\||;)\s*(bun|bunx|pnpm|yarn|deno|make|docker)\b/g)].every((m) => has(m[1]));
}
async function testable(repo) {
  let text; try { text = await gh(['api', '-H', 'Accept: application/vnd.github.raw', `repos/${repo}/contents/package.json`]); } catch { return true; } // not a Node project
  try { return canTest(JSON.parse(text)); } catch { return true; }
}
// Checks that the project can be installed here, and reads its own rules before choosing it. When they cannot be read, the project is left alone.
async function suits(repo) {
  const get = (p, raw) => gh(['api', ...(raw ? ['-H', 'Accept: application/vnd.github.raw'] : []), `repos/${repo}/contents/${p}`]);
  let files; try { files = JSON.parse(await get('')); } catch { return false; }
  // The lock file shows what installs the project, also when package.json does not say.
  const lock = { 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'bun.lock': 'bun', 'bun.lockb': 'bun' }, need = files.map((f) => lock[f.name]).find(Boolean);
  if (need && !installed(need) && !files.some((f) => f.name === 'package-lock.json')) return false;
  for (const d of files.filter((f) => f.type === 'dir' && ['.github', 'docs'].includes(f.name))) try { files.push(...JSON.parse(await get(d.path))); } catch {}
  const rules = files.filter((f) => f.type === 'file' && RULES.test(f.name)).slice(0, 8);
  try { return !refusesAI((await Promise.all(rules.map((f) => get(encodeURI(f.path), true)))).join('\n\n')); } catch { return false; }
}
export async function randomIssue({ repo, where, skip = () => false }) {
  if (where === 'public') {
    for (const language of ['javascript', 'typescript', 'python'].sort(() => Math.random() - 0.5)) {
      const found = JSON.parse(await gh(['search', 'issues', '--label', 'good first issue', '--label', 'bug', '--state', 'open', '--no-assignee', '--archived=false', '--visibility', 'public', '--language', language, '--sort', 'updated', '--limit', '100', '--json', 'repository,number,title,labels,body', '--', '-linked:pr']))
        .map((i) => ({ repo: i.repository.nameWithOwner, number: i.number, title: i.title, labels: i.labels, body: i.body })).filter((i) => validRepo(i.repo) && !wantsMore(i) && !skip(i));
      for (let tries = 0; tries < 8 && found.length; tries++) {
        const i = pick(found); found.splice(found.indexOf(i), 1);
        const about = await repoInfo(i.repo).catch(() => null);
        if (about && !about.archived && about.sizeMB < 150 && await testable(i.repo) && await suits(i.repo)) return i; // big projects take too long to download and test
      }
    }
    throw new Error('No suitable public issue turned up. Try again.');
  }
  const names = repo ? [repo] : (await listRepos()).filter((r) => r.issues > 0).map((r) => r.name).sort(() => Math.random() - 0.5);
  for (const name of names.slice(0, 10)) {
    const open = (await listIssues(name)).map((i) => ({ repo: name, number: i.number, title: i.title, labels: i.labels })).filter((i) => !skip(i));
    const bugs = open.filter((i) => !wantsMore(i));
    if (bugs.length) return pick(bugs);
  }
  throw new Error(repo ? 'This repository has no open bugs left to try.' : 'Your repositories have no open bugs left to try.');
}

export async function openDraftPR(repo, dir, { base, branch, title, body, issue, fork }) {
  const who = await me(), by = ['-c', `user.name=${who.name}`, '-c', `user.email=${who.email}`];
  await git(dir, ['checkout', '-q', '-B', branch]);
  if (await git(dir, ['diff', '--cached', '--name-only'])) await git(dir, [...by, 'commit', '-q', '-m', `${title}\n\nFixes #${issue}`]);
  if (fork) { // someone else's project: push to the person's own copy and propose it from there
    await gh(['repo', 'fork', repo, '--clone=false']);
    const mine = JSON.parse(await gh(['api', `repos/${repo}/forks?per_page=100&sort=newest`])).find((f) => f.owner.login === who.login)?.full_name || `${who.login}/${repo.split('/')[1]}`;
    if (!validRepo(mine)) throw new Error('Could not find your copy of this project.');
    await git(dir, ['push', '-q', `${BASE}${mine}${BASE.startsWith('https:') ? '.git' : ''}`, branch]);
  } else await git(dir, ['push', '-q', '-u', 'origin', branch]);
  const f = path.join(path.dirname(dir), 'pr.md');
  fs.writeFileSync(f, body);
  return (await gh(['pr', 'create', '-R', repo, '--draft', '--base', base, '--head', fork ? `${who.login}:${branch}` : branch, '--title', title, '--body-file', f])).trim().split('\n').pop();
}
export const isPublic = async (repo) => JSON.parse(await gh(['repo', 'view', repo, '--json', 'visibility'])).visibility === 'PUBLIC';
export const newIssue = async (repo, title, body) => (await gh(['issue', 'create', '-R', repo, '--title', title, '--body', body])).trim().split('\n').pop();
export async function prState(url) { return JSON.parse(await gh(['pr', 'view', url, '--json', 'state'])).state.toLowerCase(); }
// False once the commit exists, e.g. when a push failed and the user retries.
export const stillStaged = async (dir) => !(await git(dir, ['log', '-1', '--format=%D'])).includes('patchling/');
