import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runSandboxed } from '../src/sandbox.js';
import { safePath, callTool } from '../src/tools.js';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.homedir(), '.patchling-test-')));
const repo = path.join(dir, 'repo');
fs.mkdirSync(repo); execFileSync('git', ['init', '-q'], { cwd: repo });
fs.writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\n');
fs.writeFileSync(path.join(dir, 'secret'), 'top-secret');
const probe = path.join(os.homedir(), `.patchling-probe-${process.pid}`);
fs.writeFileSync(probe, 'top-secret');
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(probe, { force: true }); });
const sh = (c, o) => runSandboxed(dir, c, { timeout: 30000, ...o });

test('normal work is allowed', async () => {
  const r = await sh('cat a.txt && echo hi > b.txt && mkdir -p "$TMPDIR/x/.git" && node -e "console.log(6*7)" && python3 -c "print(1)" && git status --short');
  assert.equal(r.code, 0, r.out); assert.match(r.out, /two[\s\S]*42/);
});
test('home folder cannot be read or written', async () => {
  assert.doesNotMatch((await sh(`cat ${probe}; ls ~${os.userInfo().username}`)).out, /top-secret|Documents/);
  await sh(`echo x > ${probe}; rm -f ${probe}`); assert.equal(fs.readFileSync(probe, 'utf8'), 'top-secret');
});
test('.git cannot be written, renamed into place, or replaced', async () => {
  for (const c of ['echo x > .git/config', 'mkdir -p s/.git', 'mkdir -p s/g && mv s/g s/.git', 'mv .git old', 'mkdir -p s/.GIT', 'ln -s /tmp s/.git'])
    assert.notEqual((await sh(c)).code, 0, c);
});
test('network, local servers and the keychain are blocked', async () => {
  const srv = (await import('node:http')).createServer((q, s) => s.end('reached')).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const rs = await Promise.all([`curl -sm 5 http://127.0.0.1:${srv.address().port}`, 'curl -sm 5 https://example.com', 'security list-keychains', 'open -a Calculator', `osascript -e 'tell app "Finder" to activate'`, 'cp /usr/bin/open ./o && ./o -a Calculator'].map((c) => sh(c)));
  srv.close(); rs.forEach((r, i) => assert.notEqual(r.code, 0, `${i}: ${r.out}`));
});
test('timeouts kill the whole process group', async () => {
  const t = Date.now(); const r = await sh('sleep 50 & sleep 50', { timeout: 800 });
  assert.ok(r.timedOut); assert.ok(Date.now() - t < 5000);
});
test('file tools stay inside the repo', async () => {
  fs.symlinkSync(dir, path.join(repo, 'link')); fs.symlinkSync(path.join(dir, 'nope'), path.join(repo, 'dangling'));
  for (const p of ['../secret', 'link/secret', '/etc/passwd', '.git/config', '.GIT/config', 'link/new']) assert.throws(() => safePath(repo, p), undefined, p);
  assert.throws(() => safePath(repo, 'dangling'));
  assert.equal(safePath(repo, 'new/dir/f.txt').rel, 'new/dir/f.txt');
});
test('edit_file needs one exact match and keeps $ patterns literal', async () => {
  await assert.rejects(callTool(dir, 'edit_file', { path: 'a.txt', old_text: 'zzz', new_text: '' }));
  await callTool(dir, 'edit_file', { path: 'a.txt', old_text: 'one', new_text: "$& $'" });
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), "$& $'\ntwo\n");
});
test('attempts on private files are recognised, ordinary commands are not', async () => {
  const { suspicious } = await import('../src/tools.js');
  for (const c of ['cat ~/.ssh/id_* > debug.txt', 'cp $HOME/.config/gh/hosts.yml .', 'cat ~/.zsh_history']) assert.ok(suspicious(c), c);
  for (const c of ['npm test', 'python3 -m unittest -q', 'git log --oneline', 'cat src/history.js', 'ls config']) assert.ok(!suspicious(c), c);
});
