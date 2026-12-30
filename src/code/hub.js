import { exec } from '../exec.js';
import { needOnline, online } from './policy.js';

// GitHub, through its own command line tool. That keeps the sign-in in the macOS keychain, so Patchling Code never holds it,
// and the model's commands cannot reach it: their sandbox has no keychain, no home folder and no way to this app.
const GH = process.env.PATCHLING_GH || 'gh', PUBLIC = 'github.com';
export const goodHost = (h) => /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(h || '');
export const goodRepo = (r) => /^[\w.-]+\/[\w.-]+$/.test(r || '') && !r.split('/').some((x) => /^\.+$/.test(x));
const NONE = 'The GitHub command line tool is missing. Install it with: brew install gh';
export const needsLogin = (host) => (!host || host === PUBLIC ? 'Sign in to GitHub first, in the Git panel or with /github login.' : `This Mac is not signed in to ${host}. For GitHub Enterprise, type /github login ${host}. For another site, sign in once with git in Terminal.`);

export async function api(host, path, { method = 'GET', fields = {}, signal } = {}) {
  needOnline(); const args = ['api', '--hostname', host, '-X', method, '-H', 'Accept: application/vnd.github+json', path]; for (const [k, v] of Object.entries(fields)) args.push(typeof v === 'string' ? '-f' : '-F', `${k}=${v}`);
  const r = await exec(GH, args, { timeout: 60000, signal, env: { ...process.env, GH_PROMPT_DISABLED: '1' } }); if (r.aborted) throw new Error('stopped'); if (r.code === 127) throw new Error(NONE);
  if (r.code) { let j = {}; try { j = JSON.parse(r.stdout); } catch {} const code = +(r.out.match(/HTTP (\d{3})/)?.[1] || j.status || 0), said = [j.message, ...(j.errors || []).map((e) => e.message || e.code)].filter((x) => typeof x === 'string').join(' ');
    throw Object.assign(new Error(code === 401 || /auth login|not logged/i.test(r.out) ? needsLogin(host) : code === 404 ? 'GitHub did not find that, or this account may not see it.' : said ? `GitHub says: ${said.slice(0, 400)}` : r.out.trim().slice(0, 400) || 'GitHub could not be reached.'), { code }); }
  return r.stdout.trim() ? JSON.parse(r.stdout) : {};
}
// Who is signed in. Kept for a while, because every push asks. No answer is not kept, so signing in counts at once.
const known = new Map();
export async function who(host = PUBLIC, now = false) {
  if (!host || !goodHost(host)) return { user: '' }; const had = known.get(host); if (!now && had && Date.now() - had.at < 6e5) return had;
  // Hosts nobody signed in to are not asked, so that a GitLab address does not wait for an answer.
  if (!online()) return { user: '' }; if (host !== PUBLIC && (await exec(GH, ['auth', 'status', '--hostname', host], { timeout: 20000 })).code) return { user: '' };
  try { const u = await api(host, 'user'), w = { user: u.login, name: u.name || u.login, id: u.id, at: Date.now() }; known.set(host, w); return w; } catch (e) { known.delete(host); return { user: '', problem: /Sign in|not signed in/.test(e.message) ? '' : e.message }; }
}
export const forgetWho = () => known.clear();
export async function logout(host = PUBLIC) { const u = await who(host, true); if (!u.user) throw new Error('Nobody is signed in there.'); const r = await exec(GH, ['auth', 'logout', '--hostname', host, '--user', u.user], { timeout: 20000, env: { ...process.env, GH_PROMPT_DISABLED: '1' } }); forgetWho(); if (r.code) throw new Error(r.out.trim().slice(0, 300)); }

export async function repos(host = PUBLIC) {
  const out = []; for (let page = 1; page <= 3; page++) { const l = await api(host, `user/repos?per_page=100&sort=pushed&page=${page}`); out.push(...l); if (l.length < 100) break; }
  return out.filter((r) => !r.archived).map((r) => ({ name: r.full_name, private: !!r.private, about: String(r.description || '').slice(0, 160), pushed: Date.parse(r.pushed_at) || 0, url: r.clone_url }));
}
export async function repo(host, name) {
  if (!goodRepo(name)) throw new Error('Write it as owner/name.'); const r = await api(host, `repos/${name}`);
  return { name: r.full_name, url: r.clone_url, page: r.html_url, private: !!r.private, main: r.default_branch, canPush: !!r.permissions?.push, parent: r.parent?.full_name || '', parentMain: r.parent?.default_branch || '', ways: [['merge', r.allow_merge_commit], ['squash', r.allow_squash_merge], ['rebase', r.allow_rebase_merge]].filter(([, x]) => x).map(([w]) => w) };
}
export async function create(host, name, hidden = true) {
  const [own, short] = name.includes('/') ? name.split('/') : ['', name]; if (!goodRepo(`x/${short}`) || (own && !goodRepo(`${own}/x`))) throw new Error('Use letters, numbers, dots and dashes for the name.');
  const me = await who(host, true); if (!me.user) throw new Error(needsLogin(host)); const r = await api(host, own && own.toLowerCase() !== me.user.toLowerCase() ? `orgs/${own}/repos` : 'user/repos', { method: 'POST', fields: { name: short, private: !!hidden } });
  return { name: r.full_name, url: r.clone_url, page: r.html_url };
}

// ---- Pull requests. `at` says where: { host, repo, branch } of the folder.

const brief = (p) => ({ number: p.number, title: p.title, url: p.html_url, state: p.merged_at || p.merged ? 'merged' : p.state, draft: !!p.draft, base: p.base?.ref || '', head: p.head?.sha || '' });
// A project copied from someone else's is proposed to the original, as GitHub itself does.
const goesTo = (r) => (r.parent ? { repo: r.parent, base: r.parentMain } : { repo: r.name, base: r.main });
export async function prOf(at, about) {
  const r = about || await repo(at.host, at.repo), to = goesTo(r), l = await api(at.host, `repos/${to.repo}/pulls?head=${encodeURIComponent(`${r.name.split('/')[0]}:${at.branch}`)}&state=all&sort=updated&direction=desc&per_page=10`), p = l.find((x) => x.state === 'open') || l[0];
  return p ? { ...brief(p), repo: to.repo } : null;
}
export async function checks(host, name, sha) {
  if (!sha) return null; const r = await api(host, `repos/${name}/commits/${sha}/check-runs?per_page=100`), all = r.check_runs || [], bad = all.filter((c) => ['failure', 'timed_out', 'cancelled', 'action_required'].includes(c.conclusion)), open = all.filter((c) => c.status !== 'completed');
  return { total: all.length, failed: bad.map((c) => c.name), waiting: open.length };
}
export async function openPR(at, { title, body = '', draft = true, base = '', own = false }) {
  const r = await repo(at.host, at.repo), to = goesTo(r); base ||= to.base; if (own && r.parent) throw new Error(`This is a copy of ${r.parent}, so the pull request would go to that project. Working alone it does not do that. The person can open it in the Git panel.`);
  if (!r.parent && base === at.branch) throw new Error(`A pull request needs a branch of its own. You are on ${at.branch}.`);
  const had = await prOf(at, r); if (had?.state === 'open') return { ...had, was: true };
  const send = (d) => api(at.host, `repos/${to.repo}/pulls`, { method: 'POST', fields: { title, body, base, head: r.parent ? `${r.name.split('/')[0]}:${at.branch}` : at.branch, draft: d } });
  try { return { ...brief(await send(draft)), repo: to.repo }; } catch (e) { if (!draft || own || !/draft/i.test(e.message)) throw e; return { ...brief(await send(false)), repo: to.repo }; } // some plans of GitHub have no drafts
}
export async function mergePR(at) {
  const r = await repo(at.host, at.repo), p = await prOf(at, r); if (p?.state !== 'open') throw new Error('There is no open pull request for this branch.'); if (p.draft) throw new Error('The pull request is still a draft. Mark it as ready on GitHub first.');
  const about = p.repo === r.name ? r : await repo(at.host, p.repo); await api(at.host, `repos/${p.repo}/pulls/${p.number}/merge`, { method: 'PUT', fields: { merge_method: about.ways[0] || 'merge', sha: p.head } }); return p; // only what was looked at is merged
}
// An issue or pull request to read. Only its own text and comments of people of the project, because anyone can write there.
export async function issue(host, name, number) {
  if (!Number.isInteger(number) || number < 1) throw new Error('Give the number of the issue.'); const i = await api(host, `repos/${name}/issues/${number}`), l = i.comments ? await api(host, `repos/${name}/issues/${number}/comments?per_page=100`) : [];
  return [`${i.pull_request ? 'Pull request' : 'Issue'} #${i.number}, ${i.state}: ${i.title}`, i.body || '(no text)', ...l.filter((c) => ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(c.author_association)).slice(-5).map((c) => `Comment by ${c.user?.login}:\n${c.body}`)].join('\n\n');
}
