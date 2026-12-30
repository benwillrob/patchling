import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOME, settings, saveSettings } from '../config.js';
import * as A from '../account.js';
import * as G from './git.js';
import * as H from './hub.js';
import { leaving, needOnline, online } from './policy.js';
import { chats, create, say2, save } from './chat.js';
import { share } from './gittool.js';

// What the Git panel of the app asks for. Everything here is a button the person pressed.
const at = (s) => ({ host: s.remote.host, repo: s.remote.repo, branch: s.branch }), onHub = async (s) => !!(s.remote?.repo && H.goodRepo(s.remote.repo) && (await H.who(s.remote.host)).user);
const folderOf = (b) => { const f = String(b.folder || ''); if (!(settings.folders || []).includes(f) || !fs.existsSync(f)) throw new Error('That folder is not open in Patchling Code.'); return f; };
const tmp = path.join(HOME, 'tmp', 'git');
// Files that change under a chat at work confuse it, and what it is halfway through could get lost.
const quiet = (folder) => { if ([...chats.values()].some((c) => c.folder === folder && c.live.busy)) throw new Error('A chat is working in this folder. Wait until it is done, or stop it first.'); };
// Chats that are open have to know that the files are different now.
const tell = (folder, text) => { for (const c of chats.values()) if (c.folder === folder && c.messages.length) { c.seen = []; say2(c, `[The person used git: ${text}]`); save(c); } };

export async function overview(folder) {
  const s = await G.status(folder); if (!s.uses) return { uses: false };
  const [b, commits] = await Promise.all([G.branches(folder), G.log(folder)]);
  return { uses: true, branch: s.branch, first: s.first, upstream: s.upstream, ahead: s.ahead, behind: s.behind, files: s.files.slice(0, 500), more: Math.max(0, s.files.length - 500), outside: s.outside, busyWith: s.busyWith, aside: s.aside, main: s.main, isMain: G.isMain(s.branch, s.main), remote: s.remote && { name: s.remote.name, url: s.remote.url, host: s.remote.host, repo: s.remote.repo }, here: b.here, online: b.online, commits };
}
// The pull request of this branch, and whether its checks passed. Asked apart, because it goes online.
export async function pull(folder) {
  const s = await G.status(folder); if (!s.uses || !s.remote || !online()) return { hub: false }; if (!(await onHub(s))) return { hub: false };
  const r = await H.repo(s.remote.host, s.remote.repo), p = s.branch ? await H.prOf(at(s), r) : null; const c = p?.state === 'open' ? await H.checks(s.remote.host, p.repo, p.head).catch(() => null) : null;
  return { hub: true, page: r.page, main: r.parentMain || r.main, to: r.parent || r.name, canPush: r.canPush, pr: p, checks: c };
}
const ACTS = {
  init: (f) => G.init(f), commit: (f, b) => G.commit(f, b.text, { files: Array.isArray(b.files) ? b.files.map(String) : undefined, tmp: b.checks === false ? undefined : tmp }), fetch: async (f) => { await G.fetchNow(f); return { text: '' }; }, push: (f) => G.push(f),
  branch: (f, b) => G.branch(f, b.text), 'delete-branch': (f, b) => G.dropBranch(f, b.text), merge: (f, b) => G.merge(f, b.text), abort: (f) => G.abort(f), aside: (f) => G.aside(f), back: (f) => G.back(f), discard: (f, b) => G.discard(f, (b.files || []).map(String)), pull: (f) => G.pull(f),
  'open-pr': async (f, b) => { const p = await share(f, { title: b.text, body: b.body, draft: b.draft !== false }); return { text: `${p.was ? 'The pull request has the new commits now' : `Opened pull request ${p.number}`}.`, link: p.url }; },
  'merge-pr': async (f) => { const s = await G.status(f); if (!s.remote) throw new Error('This project is not on GitHub.'); const p = await H.mergePR(at(s)); return { text: `Merged pull request ${p.number}.`, link: p.url }; },
};
const MOVES = ['branch', 'merge', 'abort', 'aside', 'back', 'discard', 'pull'];
export async function act(b) {
  const f = folderOf(b), work = Object.hasOwn(ACTS, b.do) && ACTS[b.do]; if (!work) throw new Error('Unknown.'); if (MOVES.includes(b.do)) quiet(f);
  const r = await work(f, b); if (r.text && b.do !== 'push') tell(f, r.text); return { text: r.text || '', link: r.link || '', conflicts: r.conflicts || [] };
}

// ---- Connecting to a repository, and getting one

// Commits what is there when nothing was committed yet, and says no when something should not go online.
async function ready(f, sure) {
  const s = await G.status(f), few = (l) => l.slice(0, 8).join(', ') + (l.length > 8 ? ` and ${l.length - 8} more` : ''); if (s.busyWith) throw new Error(`A ${s.busyWith} is not finished yet. Finish it first.`); if (!s.branch) throw new Error('You are not on a branch. Make one first.');
  const made = s.first && G.ignore(s.root), look = async () => { const l = await G.beforeSharing(f); if (l.big.length) throw new Error(`GitHub takes no files over 100 MB: ${few(l.big)}. Add them to .gitignore${s.first ? '' : ', and take them out of the older commits,'} first.`); return l.secret; };
  let said = ''; if (s.first) { await look(); said = (await G.commit(f, 'First commit', { tmp })).text; }
  const secret = await look(); if (secret.length && !sure) throw new Error(`These may hold passwords or keys: ${few(secret)}. Nothing was put online.`);
  return [said, made && 'Made a .gitignore, which keeps things like .env and node_modules out.', !s.first && s.files.length && 'Changes that are not committed yet stayed here.'].filter(Boolean).join(' ');
}
const dashed = (n) => String(n).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '-').replace(/^[-.]+|-+$/g, '');
async function free(host, name) {
  const me = await H.who(host, true); if (!me.user) throw new Error(me.problem || H.needsLogin(host)); const full = name.includes('/') ? name : `${me.user}/${name}`; if (!H.goodRepo(full)) throw new Error('Use letters, numbers, dots and dashes for the name.');
  let had; try { had = await H.repo(host, full); } catch (e) { if (e.code !== 404) throw e; } if (had) throw new Error(`There is already a repository ${had.name} on GitHub. Pick another name, or connect to that one.`);
}
// A project folder goes to GitHub in one step: git, a first commit, the repository, and the push. All that can be said no to
// comes before the repository is made, so that no empty one is left behind.
async function put(f, b) {
  quiet(f); const host = String(b.host || 'github.com'), before = await G.status(f), old = before.uses && before.remotes.find((r) => r.name === 'origin'); if (before.remotes?.length && !b.replace) throw new Error('This project is already connected to a repository.');
  let url = String(b.url || '').trim(), name = String(b.create || '').trim(); if (b.create) await free(host, name); else { if (H.goodRepo(url)) url = `https://${host}/${url}.git`; name = G.parse(url)?.repo || url; }
  if (!before.uses) await G.init(f); const told = await ready(f, !!b.sure); if (b.create) ({ url, name } = await H.create(host, name, b.private !== false));
  await G.connect(f, url, !!b.replace); const was = old && old.url !== url ? ` It was connected to ${old.url} before. Nothing was changed there.` : '';
  try {
    if (!b.create && !(await G.isEmpty(f))) { await G.fetchNow(f); return { text: `Connected to ${name}. There are files in it already, so nothing was pushed. Pull to bring both together, then push. ${told}${was}`.trim() }; }
    await G.push(f);
  } catch (e) { return { text: `Connected to ${name}, but your files are not there yet: ${e.message} Press Push to try again.${was}` }; }
  const s = await G.status(f), more = (await G.branches(f)).here.length - 1; return { text: `Your project is in ${name} now. ${told}${more > 0 ? ` Only ${s.branch} was pushed. Switch to another branch to push that one too.` : ''}${was}`.replace(/ +/g, ' ').trim(), link: s.remote.host ? `https://${s.remote.host}/${s.remote.repo}` : '' };
}
// A new project from nothing: a folder with git in it, and a repository on GitHub if wanted.
export async function begin(b) {
  const name = String(b.name || '').trim(), repo = dashed(name), host = 'github.com'; if (!name || name.length > 100 || /[/:\\\0-\x1f]/.test(name) || name.startsWith('.')) throw new Error('That name cannot be used for a folder.');
  if (b.hub) { needOnline(); if (!repo) throw new Error('Use letters, numbers, dots and dashes for the name.'); await free(host, repo); }
  const into = String(b.into || place()); if (into === path.join(os.homedir(), 'Developer')) fs.mkdirSync(into, { recursive: true }); if (!fs.existsSync(into)) throw new Error('The folder to put it in does not exist.');
  const dir = path.join(into, name); try { fs.mkdirSync(dir); } catch (e) { throw new Error(e.code === 'EEXIST' ? `There is already a folder ${name} there. Open it, and press Git to put it on GitHub.` : `The folder could not be made: ${e.message}`); }
  fs.writeFileSync(path.join(dir, 'README.md'), `# ${name}\n`); G.ignore(dir); saveSettings({ cloneTo: into }); const c = create(dir); let problem = '', text = '', link = '';
  try { await G.init(c.folder); await G.commit(c.folder, 'First commit'); } catch (e) { problem = `The project is there, but the first commit did not work: ${e.message}`; }
  if (b.hub && !problem) try { ({ text, link = '' } = await put(c.folder, { create: repo, private: b.private })); if (!link) problem = text; } catch (e) { problem = `The project is there, but not on GitHub: ${e.message}`; }
  return { chat: c.id, folder: c.folder, text, link, problem };
}
export async function link(b) {
  if (b.push) { const f = folderOf(b); needOnline(); const r = await put(f, b); tell(f, r.text); return r; }
  const f = folderOf(b); needOnline(); let url = String(b.url || '').trim(), name = '';
  if (b.create) { if ((await G.status(f)).remotes?.length && !b.replace) throw new Error('This project is already connected to a repository.'); if (!(await G.rootOf(f))) await G.init(f); const r = await H.create(String(b.host || 'github.com'), String(b.create).trim(), b.private !== false); url = r.url; name = r.name; }
  else { if (H.goodRepo(url)) url = `https://${b.host || 'github.com'}/${url}.git`; if (!(await G.rootOf(f))) await G.init(f); name = G.parse(url)?.repo || url; }
  await G.connect(f, url, !!b.replace); const s = await G.status(f); if (!b.create) try { await G.fetchNow(f); } catch (e) { return { text: `Connected to ${name}, but it could not be opened yet: ${e.message}` }; }
  return { text: `Connected to ${name}.${s.first ? ' Make a first commit, then push it.' : b.create ? ' Push to put your commits there.' : ''}` };
}
let get = { state: 'idle' }, stop = null;
export const clones = () => get;
export const place = () => { const had = settings.cloneTo; if (had && fs.existsSync(had)) return had; const h = os.homedir(); return ['Developer', 'Projects', 'Code', 'src'].map((d) => path.join(h, d)).find((d) => fs.existsSync(d)) || path.join(h, 'Developer'); };
export function clone(b) {
  needOnline(); if (get.state === 'running') throw new Error('Another repository is still being downloaded.'); let url = String(b.url || '').trim(); if (H.goodRepo(url)) url = `https://${b.host || 'github.com'}/${url}.git`;
  const into = String(b.into || place()); if (into === path.join(os.homedir(), 'Developer')) fs.mkdirSync(into, { recursive: true }); const now = (get = { state: 'running', name: G.parse(url)?.repo || url }); stop = new AbortController();
  return G.clone(url, into, b.name, stop.signal).then((folder) => { saveSettings({ cloneTo: into }); Object.assign(now, { state: 'done', folder, chat: create(folder).id }); }, (e) => { Object.assign(now, e.message === 'stopped' ? { state: 'idle' } : { state: 'failed', problem: e.message }); });
}
export const stopClone = () => { stop?.abort(); };
leaving.add(() => { stopClone(); A.cancelLogin(); });

export async function hub(q = {}) { const w = online() ? await H.who('github.com', !!q.now) : { user: '' }; return { user: w.user || '', problem: w.problem || '', login: A.loginStatus(), clone: get, place: place() }; }
export async function login(host = '') { needOnline(); H.forgetWho(); return A.startLogin(host || undefined); }
export const cancelLogin = () => A.cancelLogin();
