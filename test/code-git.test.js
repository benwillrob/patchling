// Git and GitHub in Patchling Code. Bare folders stand in for the server, and a scripted gh for GitHub.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const box = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-')), GH = path.join(box, 'gh');
process.env.PATCHLING_GH = GH;
// Answers from hub.json, by method and path, and writes down what it was asked.
fs.writeFileSync(GH, `#!/usr/bin/env node
const fs = require('fs'), a = process.argv.slice(2), hub = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(box, 'hub.json'))}, 'utf8')); fs.appendFileSync(${JSON.stringify(path.join(box, 'gh.log'))}, JSON.stringify(a) + '\\n');
if (a[0] === 'auth') process.exit(hub.user && a[1] === 'status' && a.includes('github.com') ? 0 : 1);
const m = a[a.indexOf('-X') + 1], p = a.find((x, i) => i > 0 && !x.startsWith('-') && !['--hostname', '-X', '-H', '-f', '-F'].includes(a[i - 1])).split('?')[0];
if (!hub.user) { console.error('gh: Bad credentials (HTTP 401)'); process.exit(1); } if (p === 'user') { console.log(JSON.stringify({ login: hub.user, name: 'Ann', id: 7 })); process.exit(0); }
const r = hub[m + ' ' + p]; if (!r) { console.error('gh: Not Found (HTTP 404)'); process.exit(1); } if (r.fail) { console.log(JSON.stringify({ message: r.fail })); console.error('gh: ' + r.fail + ' (HTTP 422)'); process.exit(1); } console.log(JSON.stringify(r));
`, { mode: 0o755 });
import test from 'node:test';
import assert from 'node:assert/strict';
const { project, plan, asked, talk, told, temp, FILES } = await import('./code.fake.js');
const { settings } = await import('../src/config.js');
const C = await import('../src/code/chat.js'), G = await import('../src/code/git.js'), H = await import('../src/code/hub.js'), P = await import('../src/code/gitpanel.js'), T = await import('../src/code/gittool.js'), { block } = await import('../src/code/policy.js'), { decide } = await import('../src/code/rules.js');
test.after(() => fs.rmSync(box, { recursive: true, force: true }));

const REPO = { full_name: 'ann/app', clone_url: 'https://github.com/ann/app.git', html_url: 'https://github.com/ann/app', private: true, default_branch: 'main', permissions: { push: true }, allow_squash_merge: true };
const hub = (x = {}) => { fs.writeFileSync(path.join(box, 'hub.json'), JSON.stringify({ user: 'ann', 'GET repos/ann/app': REPO, 'GET repos/ann/app/pulls': [], ...x })); fs.writeFileSync(path.join(box, 'gh.log'), ''); H.forgetWho(); }, calls = () => fs.readFileSync(path.join(box, 'gh.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const sh = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
// A project on main, connected to a server, with a second copy of it as a colleague.
function pair(name, files = FILES) {
  const p = project(name, files), server = path.join(temp, `${name}.git`), other = path.join(temp, `${name}-other`); sh(p.dir, 'branch', '-M', 'main'); execFileSync('git', ['init', '-q', '--bare', '-b', 'main', server]); sh(p.dir, 'remote', 'add', 'origin', server); sh(p.dir, 'push', '-q', '-u', 'origin', 'main'); sh(p.dir, 'remote', 'set-head', 'origin', 'main');
  execFileSync('git', ['clone', '-q', server, other]); sh(other, 'config', 'user.name', 'b'); sh(other, 'config', 'user.email', 'b@example.com');
  return { ...p, server, other, put: (f, t) => fs.writeFileSync(path.join(p.dir, f), t), theirs: (f, t, m = 'theirs') => { fs.writeFileSync(path.join(other, f), t); sh(other, 'add', '.'); sh(other, 'commit', '-qm', m); sh(other, 'push', '-q'); } };
}
const online = (p, branch) => { try { return sh(p.server, 'log', '--format=%s', branch).split('\n'); } catch { return []; } };
hub();

test('it reads addresses, and takes none that is not a repository', () => {
  for (const u of ['https://github.com/ann/app', 'https://github.com/ann/app.git', 'git@github.com:ann/app.git', 'ssh://git@github.com:22/ann/app.git', 'https://x:secret@github.com/ann/app.git']) assert.deepEqual(G.parse(u), { host: 'github.com', repo: 'ann/app' }, u);
  assert.equal(G.parse('https://git.company.com/team/sub/app.git').repo, 'team/sub/app'); for (const u of ['ext::sh -c id', '--upload-pack=id', 'http://github.com/a/b', 'file:///etc', '/tmp/x', '-oProxyCommand=x@h:a/b', 'https://github.com/../b', '']) assert.equal(G.parse(u), null, u);
  assert.equal(G.noSecret('https://x:secret@github.com/a/b'), 'https://github.com/a/b');
});
test('it says what changed, and shows each change', async () => {
  const p = pair('look'); p.put('sum.js', 'export const sum = 1;\n'); p.put('new file é.txt', 'hi\n'); fs.rmSync(path.join(p.dir, 'check.js')); const s = await G.status(p.dir);
  assert.deepEqual(s.files.map((f) => [f.path, f.kind]).sort(), [['check.js', 'deleted'], ['new file é.txt', 'new'], ['sum.js', 'changed']]); assert.deepEqual([s.branch, s.upstream, s.ahead, s.behind, s.main], ['main', 'origin/main', 0, 0, 'main']);
  assert.match((await G.diffOf(p.dir, 'sum.js')).text, /export const sum/); assert.match((await G.diffOf(p.dir, 'check.js')).text, /all good/); assert.deepEqual(await G.status(path.join(temp)), { uses: false });
});
test('a commit takes only what was picked, leaves secrets out, and leaves the rest alone', async () => {
  const p = pair('commit'); p.put('sum.js', 'one\n'); p.put('check.js', 'two\n'); p.put('.env', 'KEY=1\n'); p.put('it\'s "odd" [x].txt', 'x\n');
  await assert.rejects(G.commit(p.dir, ' '), /Write what/); await G.commit(p.dir, 'only sum\n\n# not a comment', { files: ['sum.js'] }); assert.equal(sh(p.dir, 'show', '--name-only', '--format='), 'sum.js'); assert.match(sh(p.dir, 'log', '-1', '--format=%b'), /# not a comment/);
  const r = await G.commit(p.dir, 'the rest'); assert.match(r.text, /Left out \.env/); assert.deepEqual((await G.status(p.dir)).files.map((f) => [f.path, f.secret]), [['.env', true]]); await assert.rejects(G.commit(p.dir, 'x'), /may hold secrets/);
  await G.commit(p.dir, 'yes, really', { files: ['.env'] }); assert.equal((await G.status(p.dir)).files.length, 0); assert.equal((await G.status(p.dir)).ahead, 3); await assert.rejects(G.commit(p.dir, 'x'), /nothing to commit/);
});
test('the first commit of a new project works, with the name from GitHub when git has none', async () => {
  hub(); const dir = path.join(temp, 'fresh'); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n'); await G.init(dir); assert.equal((await G.status(dir)).first, true); const old = process.env.GIT_CONFIG_GLOBAL; process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  try { await G.commit(dir, 'start'); assert.equal(sh(dir, 'log', '-1', '--format=%an %ae'), 'Ann 7+ann@users.noreply.github.com'); fs.writeFileSync(path.join(dir, 'b'), 'b'); hub({ user: '' }); await assert.rejects(G.commit(dir, 'x'), /does not know your name/); } finally { if (old === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = old; hub(); }
});
test('hooks of the project never run outside the sandbox, and its checks can stop a commit', async () => {
  const p = pair('hooks'), hook = (n, t) => fs.writeFileSync(path.join(p.dir, '.git/hooks', n), `#!/bin/sh\n${t}\n`, { mode: 0o755 }), tmp = path.join(temp, 'hooks-tmp'); for (const n of ['post-commit', 'pre-push', 'post-checkout', 'reference-transaction']) hook(n, `touch "${temp}/ran-${n}"`);
  hook('pre-commit', 'echo "lint: bad"; exit 1'); p.put('sum.js', 'x\n'); await assert.rejects(G.commit(p.dir, 'x', { tmp }), /pre-commit\) said no[^]*lint: bad/); assert.equal((await G.log(p.dir)).length, 1);
  hook('pre-commit', 'exit 0'); hook('commit-msg', 'grep -q good "$1"'); await assert.rejects(G.commit(p.dir, 'x', { tmp }), /commit-msg/); await G.commit(p.dir, 'good', { tmp }); await G.push(p.dir); await G.branch(p.dir, 'b'); assert.deepEqual(fs.readdirSync(temp).filter((f) => f.startsWith('ran-')), []);
});
test('branches: make, switch, one that is only online, and delete', async () => {
  const p = pair('branches'); sh(p.other, 'switch', '-qc', 'theirs'); sh(p.other, 'push', '-q', '-u', 'origin', 'theirs'); await G.fetchNow(p.dir); p.put('sum.js', 'mine\n');
  assert.match((await G.branch(p.dir, 'fix')).text, /Made the branch fix/); assert.equal(p.read('sum.js'), 'mine\n'); assert.deepEqual((await G.branches(p.dir)).online, ['theirs']); await G.commit(p.dir, 'fix'); assert.equal((await G.status(p.dir)).ahead, 1);
  await G.branch(p.dir, 'theirs'); assert.equal((await G.status(p.dir)).upstream, 'origin/theirs'); await assert.rejects(G.dropBranch(p.dir, 'fix'), /nowhere else/); await assert.rejects(G.dropBranch(p.dir, 'theirs'), /are on that branch/);
  p.put('sum.js', 'in the way\n'); await assert.rejects(G.branch(p.dir, 'fix'), /would be lost[^]*sum\.js/); for (const b of ['--orphan', 'a b', 'a..b', '', '@{-1}', 'HEAD', 'x~1']) await assert.rejects(G.branch(p.dir, b), /cannot be the name/, b);
});
test('push and pull, with newer commits online and with both sides changed', async () => {
  const p = pair('sync'); p.put('sum.js', 'mine\n'); await G.commit(p.dir, 'mine'); p.theirs('note.txt', 'hello\n'); await assert.rejects(G.push(p.dir), /Pull first/); await G.fetchNow(p.dir); const s = await G.status(p.dir); assert.deepEqual([s.ahead, s.behind], [1, 1]);
  assert.match((await G.pull(p.dir)).text, /Pulled 1 commit\./); assert.equal(p.read('note.txt'), 'hello\n'); assert.match((await G.push(p.dir)).text, /Pushed main/); assert.ok(online(p, 'main').includes('mine')); assert.match((await G.pull(p.dir)).text, /up to date/);
  await G.branch(p.dir, 'solo'); await assert.rejects(G.pull(p.dir), /not online yet/); await G.push(p.dir); assert.equal((await G.status(p.dir)).upstream, 'origin/solo');
});
test('a project goes into an empty repository, linked or cloned, and into one with only a README', async () => {
  const bare = (n) => { const d = path.join(temp, `${n}.git`); execFileSync('git', ['init', '-q', '--bare', '-b', 'main', d]); return d; }, named = (d) => { sh(d, 'config', 'user.name', 'a'); sh(d, 'config', 'user.email', 'a@example.com'); };
  const one = bare('empty1'), p = project('put', FILES, false); C.create(p.dir); await P.link({ folder: p.dir, url: one }); named(p.dir); await G.commit(p.dir, 'first'); await G.push(p.dir); assert.equal(sh(one, 'log', '--format=%s', 'main'), 'first');
  const two = bare('empty2'), dir = await G.clone(two, temp, 'cloned'); named(dir); fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n'); await G.commit(dir, 'first'); assert.deepEqual([(await G.status(dir)).upstream, (await G.status(dir)).ahead], ['', 1]);
  const c = C.create(dir, 'auto'); plan(git({ do: 'push' }), { say: 'ok' }); await talk(c, 'push it'); assert.equal(sh(two, 'log', '--format=%s', 'main'), 'first'); fs.writeFileSync(path.join(dir, 'a.txt'), 'b\n'); await G.commit(dir, 'second'); plan(git({ do: 'push' }), { say: 'ok' }); await talk(c, 'push it'); assert.match(told(), /may not push to main/);
  const r = pair('readme', { 'README.md': 'hi\n' }), q = project('joins', FILES, false); C.create(q.dir); await P.link({ folder: q.dir, url: r.server }); named(q.dir); await G.commit(q.dir, 'mine'); await assert.rejects(G.push(q.dir), /Pull first/); await G.pull(q.dir); assert.equal(q.read('README.md'), 'hi\n'); assert.equal(q.read('sum.js'), FILES['sum.js']); await G.push(q.dir); assert.ok(online(r, 'main').includes('mine'));
});
test('a project moves to a repository in one step, and what should not go online stops it', async () => {
  const bare = (n) => { const d = path.join(temp, `${n}.git`); execFileSync('git', ['init', '-q', '--bare', '-b', 'main', d]); return d; }, made = (n, url) => ({ [`POST user/repos`]: { full_name: `ann/${n}`, clone_url: url, html_url: 'x' } }), posts = () => calls().filter((a) => a.includes('POST'));
  const one = bare('move1'), p = project('move', FILES, false); C.create(p.dir); fs.writeFileSync(path.join(p.dir, '.env'), 'KEY=1\n'); fs.mkdirSync(path.join(p.dir, 'node_modules')); fs.writeFileSync(path.join(p.dir, 'node_modules/x.js'), 'x\n'); hub({ ...made('move', one), 'GET repos/ann/taken': { ...REPO, full_name: 'ann/taken' } });
  await assert.rejects(P.link({ folder: p.dir, create: 'taken', push: true }), /already a repository ann\/taken/); assert.equal((await G.status(p.dir)).uses, false); assert.equal(posts().length, 0);
  assert.match((await P.link({ folder: p.dir, create: 'move', push: true })).text, /Your project is in ann\/move now.*Made a \.gitignore/); assert.ok(posts()[0].includes('private=true')); assert.deepEqual(sh(one, 'ls-tree', '-r', '--name-only', 'main').split('\n').sort(), ['.gitignore', ...Object.keys(FILES)].sort());
  const two = bare('move2'), q = pair('old'); C.create(q.dir); q.put('keys.txt', `ghp_${'a'.repeat(36)}\n`); await G.commit(q.dir, 'oops'); q.put('sum.js', 'later\n'); hub(made('fresh', two)); await assert.rejects(P.link({ folder: q.dir, create: 'fresh', push: true }), /already connected/);
  await assert.rejects(P.link({ folder: q.dir, create: 'fresh', push: true, replace: true }), /passwords or keys: keys\.txt/); assert.equal(posts().length, 0); assert.equal((await G.status(q.dir)).remote.url, q.server);
  const r = await P.link({ folder: q.dir, create: 'fresh', push: true, replace: true, sure: true }); assert.match(r.text, /not committed yet stayed here.*connected to .*old\.git before/); assert.equal(sh(two, 'log', '-1', '--format=%s', 'main'), 'oops'); assert.equal(online(q, 'main').length, 1);
  const e = pair('has', { 'README.md': 'hi\n' }), w = project('into', FILES, false); C.create(w.dir); assert.match((await P.link({ folder: w.dir, url: e.server, push: true })).text, /nothing was pushed\. Pull/); await G.pull(w.dir); await G.push(w.dir); assert.ok(online(e, 'main').includes('First commit')); hub();
});
test('files over 100 MB are named before anything goes online, also in older commits', async () => {
  const p = pair('big'), f = path.join(p.dir, 'big.bin'); fs.closeSync(fs.openSync(f, 'w')); fs.truncateSync(f, 101 * 1024 * 1024); assert.deepEqual((await G.beforeSharing(p.dir)).big, ['big.bin']); await G.commit(p.dir, 'big'); fs.rmSync(f); await G.commit(p.dir, 'gone'); assert.deepEqual((await G.beforeSharing(p.dir)).big, ['big.bin']);
});
test('a new project starts from nothing, with or without a repository', async () => {
  const d = path.join(temp, 'new1.git'); execFileSync('git', ['init', '-q', '--bare', '-b', 'main', d]); hub({ 'POST user/repos': { full_name: 'ann/My-Game', clone_url: d, html_url: 'x' } }); const r = await P.begin({ name: 'My Game', into: temp, hub: true });
  assert.equal(path.basename(r.folder), 'My Game'); assert.ok(calls().find((a) => a.includes('POST')).includes('name=My-Game')); assert.equal(sh(d, 'show', 'main:README.md'), '# My Game'); assert.ok(C.chats.has(r.chat)); await assert.rejects(P.begin({ name: 'My Game', into: temp }), /already a folder/); for (const name of ['', '../x', '.x', 'a/b']) await assert.rejects(P.begin({ name, into: temp }), /cannot be used/);
  hub({ user: '' }); await assert.rejects(P.begin({ name: 'Other', into: temp, hub: true }), /Sign in/); assert.equal(fs.existsSync(path.join(temp, 'Other')), false); hub(); const l = await P.begin({ name: 'Local', into: temp }); assert.equal(l.problem, ''); assert.equal((await G.log(l.folder)).length, 1); assert.equal((await G.status(l.folder)).remote, null); hub();
});
test('a conflict is told, cannot be committed half done, and can be called off or finished', async () => {
  const p = pair('clash'); p.put('sum.js', 'mine\n'); await G.commit(p.dir, 'mine'); p.theirs('sum.js', 'yours\n'); const r = await G.pull(p.dir); assert.deepEqual(r.conflicts, ['sum.js']); assert.equal((await G.status(p.dir)).busyWith, 'merge');
  await assert.rejects(G.commit(p.dir, 'x'), /still have both versions/); await assert.rejects(G.branch(p.dir, 'x'), /not finished/); await G.abort(p.dir); assert.equal(p.read('sum.js'), 'mine\n');
  await G.pull(p.dir); p.put('sum.js', 'both\n'); await G.commit(p.dir, 'joined'); assert.equal(sh(p.dir, 'log', '-1', '--format=%p').split(' ').length, 2); await G.push(p.dir);
});
test('what is thrown away or put aside comes back', async () => {
  const p = pair('aside'); p.put('sum.js', 'work\n'); p.put('new.txt', 'n\n'); p.put('check.js', 'keep\n'); await G.discard(p.dir, ['sum.js', 'new.txt']); assert.equal(p.read('sum.js'), FILES['sum.js']); assert.ok(!fs.existsSync(path.join(p.dir, 'new.txt'))); assert.equal(p.read('check.js'), 'keep\n');
  await G.back(p.dir); assert.equal(p.read('sum.js'), 'work\n'); assert.equal(p.read('new.txt'), 'n\n'); await G.aside(p.dir); assert.equal((await G.status(p.dir)).files.length, 0); assert.equal((await G.status(p.dir)).aside, 1); await G.back(p.dir); assert.equal((await G.status(p.dir)).files.length, 3);
});
test('clone gets a repository, cleans up after a failure, and never writes over a folder', async () => {
  const p = pair('source'), into = path.join(temp, 'got'); fs.mkdirSync(into); const to = await G.clone(p.server, into, 'mine'); assert.equal(fs.readFileSync(path.join(to, 'sum.js'), 'utf8'), FILES['sum.js']); await assert.rejects(G.clone(p.server, into, 'mine'), /already a folder/); await assert.rejects(G.clone(p.server, into, '../x'), /cannot be used/);
  await assert.rejects(G.clone(path.join(temp, 'none.git'), into)); assert.deepEqual(fs.readdirSync(into), ['mine']); await assert.rejects(G.clone('ext::sh -c id', into), /not an address/);
  await P.clone({ url: p.server, into, name: 'two' }); assert.equal(P.clones().state, 'done'); assert.equal(C.chats.get(P.clones().chat).folder, path.join(into, 'two'));
});
test('connecting a folder: an existing repository, a new one, and never by accident over another', async () => {
  const p = project('link'), c = C.create(p.dir); hub({ 'POST user/repos': { full_name: 'ann/new', clone_url: 'https://github.com/ann/new.git', html_url: 'x' } }); assert.match((await P.link({ folder: p.dir, create: 'new' })).text, /Connected to ann\/new/); assert.equal(sh(p.dir, 'remote', 'get-url', 'origin'), 'https://github.com/ann/new.git');
  const made = calls().find((a) => a.includes('POST')); assert.ok(made.includes('private=true')); await assert.rejects(P.link({ folder: p.dir, create: 'more' }), /already connected/); await assert.rejects(G.connect(p.dir, 'https://github.com/a/b.git'), /already connected to ann\/new/); await G.connect(p.dir, 'https://github.com/a/b.git', true);
  await assert.rejects(P.act({ folder: '/etc', do: 'init' }), /not open/); C.remove(c.id); hub();
});
test('pull requests: the branch, a copy of another project, plans without drafts, and one that is there', async () => {
  const at = { host: 'github.com', repo: 'ann/app', branch: 'fix' }, pr = { number: 3, title: 'T', html_url: 'https://github.com/ann/app/pull/3', state: 'open', draft: true, base: { ref: 'main' }, head: { sha: 'abc' } };
  hub({ 'POST repos/ann/app/pulls': pr }); assert.equal((await H.openPR(at, { title: 'T', body: '@me' })).number, 3); const sent = calls().at(-1); assert.ok(sent.includes('head=fix') && sent.includes('base=main') && sent.includes('draft=true') && sent[sent.indexOf('body=@me') - 1] === '-f'); await assert.rejects(H.openPR({ ...at, branch: 'main' }, { title: 'T' }), /branch of its own/);
  hub({ 'POST repos/ann/app/pulls': { fail: 'Draft pull requests are not supported in this repository.' } }); await assert.rejects(H.openPR(at, { title: 'T' }), /Draft/); assert.ok(calls().at(-1).includes('draft=false')); hub({ 'GET repos/ann/app/pulls': [pr] }); assert.equal((await H.openPR(at, { title: 'T' })).was, true); await assert.rejects(H.mergePR(at), /still a draft/);
  hub({ 'GET repos/ann/app/pulls': [{ ...pr, draft: false }], 'PUT repos/ann/app/pulls/3/merge': { merged: true } }); await H.mergePR(at); assert.ok(calls().at(-1).includes('merge_method=squash') && calls().at(-1).includes('sha=abc'));
  hub({ 'GET repos/ann/app': { ...REPO, parent: { full_name: 'big/app', default_branch: 'dev' } }, 'GET repos/big/app/pulls': [], 'POST repos/big/app/pulls': pr }); await H.openPR(at, { title: 'T' }); assert.ok(calls().at(-1).includes('head=ann:fix') && calls().at(-1).includes('base=dev')); await assert.rejects(H.openPR(at, { title: 'T', own: true }), /copy of big\/app/); hub();
});
test('the internet block covers git and GitHub', async () => {
  const p = pair('blocked'), n = calls().length; block(true); try { for (const work of [() => G.push(p.dir), () => G.pull(p.dir), () => G.fetchNow(p.dir), () => G.clone(p.server, temp, 'no'), () => H.repos(), () => H.repo('github.com', 'ann/app'), () => P.login(), async () => P.clone({ url: 'ann/app' })]) await assert.rejects(work, /blocked/); p.put('sum.js', 'x\n'); await G.commit(p.dir, 'still works'); assert.equal((await P.pull(p.dir)).hub, false); assert.equal(calls().length, n); } finally { block(false); }
});

// ---- The model

const git = (a) => ({ calls: [['git', a]] });
test('asking first, each step is asked, and pushing is asked every time', async () => {
  const p = pair('asks'), c = C.create(p.dir, 'ask'); p.put('sum.js', 'x\n'); plan(git({ do: 'status' }), git({ do: 'branch', text: 'fix' }), git({ do: 'commit', text: 'Fix it' }), git({ do: 'push' }), { say: 'ok' });
  const q = await talk(c, 'commit it', (s) => (/branch/.test(s.title) ? 'always' : 'yes')); assert.deepEqual(q.map((x) => x.kind), ['git', 'git']); assert.match(q[1].title, /Push fix to/); assert.ok(!q[1].always); assert.deepEqual(settings.allowed[p.dir], [T.COMMITS]); assert.ok(online(p, 'fix').includes('Fix it'));
  p.put('sum.js', 'y\n'); plan(git({ do: 'commit', text: 'More' }), git({ do: 'push' })); assert.equal((await talk(c, 'push', () => 'no')).length, 1); assert.ok(!online(p, 'fix').includes('More')); C.setMode(c.id, 'plan'); plan(git({ do: 'log' }), git({ do: 'commit', text: 'x' }), { say: 'ok' }); await talk(c, 'go'); assert.match(told(), /wants to see a plan/);
});
test('working alone it asks nothing, shares only what was asked for, and never pushes to main', async () => {
  const p = pair('alone'), c = C.create(p.dir, 'auto'); p.put('sum.js', 'x\n'); plan(git({ do: 'commit', text: 'Work' }), git({ do: 'push' }), { say: 'Ready.' }); assert.deepEqual(await talk(c, 'finish the work, but do not push it'), []); assert.match(told(), /did not ask to push/); assert.equal(online(p, 'main').length, 1);
  plan(git({ do: 'push' }), git({ do: 'branch', text: 'work' }), git({ do: 'push' }), git({ do: 'merge_pull_request' }), { say: 'Pushed.' }); assert.deepEqual(await talk(c, 'now push it'), []); const said = c.messages.filter((m) => m.role === 'tool').slice(-4).map((m) => m.content); assert.match(said[0], /may not push to main/); assert.match(said[2], /Pushed work/); assert.match(said[3], /may not merge pull requests/); assert.equal(online(p, 'main').length, 1); assert.ok(online(p, 'work').includes('Work'));
});
test('what counts as asking to share', () => {
  const ok = (t, act = 'push') => T.wanted({ items: [{ kind: 'user', text: t }, { kind: 'say', text: 'push it, open a PR' }] }, act);
  for (const t of ['push it', 'commit and push', 'open a PR', 'put this on GitHub', '/push', 'publish it']) assert.ok(ok(t), t); for (const t of ['fix the bug', "don't push yet", 'never push to github', 'read the issue on GitHub', 'commit']) assert.ok(!ok(t), t);
  for (const t of ['open a draft pull request', '/pr Fix', 'fix it and make a PR', 'PR it']) assert.ok(ok(t, 'pull_request'), t); for (const t of ['push it', 'what does PR 12 do?', 'without a pull request']) assert.ok(!ok(t, 'pull_request'), t);
});
test('git typed in the terminal becomes the tool, and rules for it still count', async () => {
  const p = pair('habit', { ...FILES, '.claude/settings.json': '{"permissions":{"deny":["Bash(git push:*)"]}}' }), c = C.create(p.dir, 'auto'); p.put('sum.js', 'x\n'); plan({ calls: [['run', { command: 'git switch -c fix' }]] }, { calls: [['run', { command: 'git add -A && git commit -m "By habit"' }]] }, { calls: [['run', { command: 'git push -u origin fix' }]] }, git({ do: 'pull_request', text: 'x' }), { say: 'ok' }); await talk(c, 'commit, push and open a PR');
  assert.equal((await G.log(p.dir))[0].text, 'By habit'); const said = c.messages.filter((m) => m.role === 'tool').map((m) => m.content); for (const t of said.slice(2)) assert.match(t, /rules of this project or person forbid/); assert.deepEqual(online(p, 'fix'), []);
  for (const x of ['git push --force', 'git push origin main:prod', 'git push && rm -rf x', 'git commit -m "$(cat x)" -a', 'git commit -m staged', 'git checkout file.js', 'git push other x']) assert.equal(T.fromCommand(x), null, x); assert.equal(decide('ask', 'run', { command: 'git push' }), 'ask');
});
test('the tool is there only with git, and files a rule hides stay hidden', async () => {
  const none = C.create(project('nogit', FILES, false).dir), has = (n) => asked()[0].tools.some((t) => t.function.name === n); plan({ say: 'hi' }); await talk(none, 'hi'); assert.ok(!has('git'));
  const p = pair('hide', { ...FILES, 'secret.txt': 'a\n', '.claude/settings.json': '{"permissions":{"deny":["Read(secret.txt)"]}}' }), c = C.create(p.dir); p.put('secret.txt', 'hunter2\n'); p.put('sum.js', 'x\n'); plan(git({ do: 'diff' }), { say: 'ok' }); await talk(c, 'look'); assert.ok(has('git')); assert.match(told(), /sum\.js/); assert.ok(!told().includes('hunter2'));
  sh(p.dir, 'switch', '-qc', 'b'); sh(p.dir, 'commit', '-qam', 'x'); plan(git({ do: 'diff', text: 'main' }), { say: 'ok' }); await talk(c, 'look'); assert.match(told(), /sum\.js/); assert.ok(!told().includes('hunter2'));
});
test('the typed commands, and other chats hear about it', async () => {
  const p = pair('typed'), c = C.create(p.dir, 'ask'), notes = () => c.items.filter((i) => i.kind === 'note').map((i) => i.text).join('\n'); p.put('sum.js', 'x\n'); await C.send(c.id, '/branch fix'); C.send(c.id, '/commit Typed it'); await c.live.done; await C.send(c.id, '/push'); assert.ok(online(p, 'fix').includes('Typed it')); await C.send(c.id, '/git'); assert.match(notes(), /Everything is committed/);
  await C.send(c.id, '/github'); assert.match(notes(), /Signed in to GitHub as ann/); await assert.rejects(async () => C.send(c.id, '/merge nope'), /no branch nope/); plan({ say: 'hi' }); await talk(c, 'hi'); await C.send(c.id, '/branch main'); assert.match(c.note, /used git: Switched to main/);
  C.create(p.dir); c.live.busy = true; await assert.rejects(P.act({ folder: p.dir, do: 'branch', text: 'fix' }), /chat is working/); c.live.busy = false;
});
