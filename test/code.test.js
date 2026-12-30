// Patchling Code: whole chats with a scripted model in place of a real one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { spawn } from 'node:child_process';
import { bin, temp, FILES, project, plan, asked, told, talk, FIX, kinds } from './code.fake.js';
import { HOME, settings } from '../src/config.js';
import { gather, unload, stats } from '../src/model.js';
import { runIn } from '../src/sandbox.js';
import * as T from '../src/turns.js';
import * as C from '../src/code/chat.js';
import { decide, onlyLooks } from '../src/code/rules.js';
import { checkFolder, listFiles, search } from '../src/code/project.js';
import { learn, room } from '../src/code/room.js';

test('a chat reads, asks before it changes something, tests it and can be undone', async () => {
  const p = project('fix'), c = C.create(p.dir, 'ask');
  plan({ thought: 'Look first.', calls: [['read_file', { path: 'sum.js' }]] }, { say: 'It subtracts.', calls: [FIX] }, { calls: [['run', { command: 'npm test --silent' }]] }, { say: 'Fixed: `sum` now adds.' });
  const q = await talk(c, 'sum(2, 2) gives 0, fix it');
  assert.deepEqual(q.map((x) => x.kind), ['change', 'command']); assert.match(p.read('sum.js'), /a \+ b/); assert.equal(c.title, 'sum(2, 2) gives 0, fix it');
  assert.deepEqual(kinds(c), ['user', 'thought', 'tool:done', 'say', 'change:done', 'tool:done', 'say']);
  const change = c.items.find((i) => i.kind === 'change'); assert.match(change.text, /^Changed sum\.js:2\n/); assert.match(change.text, /-  return a - b;\n\+  return a \+ b;/);
  assert.match(c.items[5].result, /all good/); assert.equal(c.items.at(-1).text, 'Fixed: `sum` now adds.');
  const start = asked()[0].messages; assert.match(start[0].content, /^You are Patchling Code/); assert.match(start[1].content, /Files \(3\):[\s\S]*sum\.js[\s\S]*Tests run with: npm test[\s\S]*sum\(2, 2\) gives 0/);
  C.undo(c.id); assert.equal(p.read('sum.js'), FILES['sum.js']); assert.equal(change.undone, true); assert.throws(() => C.undo(c.id), /nothing to undo/);
  plan({ calls: [['list_files', { path: 'fix' }], ['read_file', { path: 'fix/sum.js' }], ['read_file', { path: '/fix/check.js' }]] }, { say: 'ok' }); await talk(c, 'look'); assert.deepEqual(c.items.slice(-4, -1).map((i) => [i.text, i.state]), [['List files', 'done'], ['Read sum.js', 'done'], ['Read check.js', 'done']]);
  plan({ say: 'Right.' }); await talk(c, 'thanks'); assert.match(JSON.stringify(c.messages), /person undid your last changes[^]*sum\.js/);
});
test('a no changes nothing and ends the turn, and a message instead says what to do', async () => {
  const p = project('no'), c = C.create(p.dir, 'ask'); plan({ calls: [FIX, ['run', { command: 'npm test' }]] });
  await talk(c, 'fix sum', () => 'no'); assert.equal(p.read('sum.js'), FILES['sum.js']); assert.deepEqual(kinds(c), ['user', 'change:refused']);
  assert.equal(C.summary(c).status, 'idle'); assert.equal(C.summary(c).canUndo, false);
  plan({ calls: [FIX] }, { say: 'Fine, I only explain.' }); await talk(c, 'again', () => 'say:only explain it');
  assert.equal(p.read('sum.js'), FILES['sum.js']); assert.match(told(), /sum\.js was NOT changed[\s\S]*They wrote: only explain it/); assert.equal(c.items.at(-1).text, 'Fine, I only explain.');
  for (const [i, m] of c.messages.entries()) if (m.tool_calls) assert.deepEqual(c.messages.slice(i + 1, i + 1 + m.tool_calls.length).map((x) => x.tool_call_id), m.tool_calls.map((k) => k.id));
});
test('planning changes nothing, and working alone still asks for the internet', async () => {
  const p = project('modes'), c = C.create(p.dir, 'plan');
  plan({ calls: [FIX, ['run', { command: 'npm test' }], ['run', { command: 'cat sum.js' }]] }, { say: '1. Change line 2.' });
  assert.deepEqual((await talk(c, 'fix sum', () => 'no')).map((q) => q.kind), ['plan']); assert.equal(c.mode, 'plan'); assert.equal(p.read('sum.js'), FILES['sum.js']); assert.deepEqual(kinds(c), ['user', 'tool:refused', 'tool:refused', 'tool:done', 'say']); assert.match(asked()[0].messages[1].content, /Planning only/);
  C.setMode(c.id, 'auto'); plan({ calls: [FIX, ['run', { command: 'npm test --silent' }], ['run', { command: 'curl -m 3 https://example.com', internet: true }]] }, { say: 'Done.' });
  const q = await talk(c, 'do it', () => 'no'); assert.deepEqual(q.map((x) => x.kind), ['internet']); assert.equal(q[0].always, ''); assert.match(p.read('sum.js'), /a \+ b/);
});
test('allowing always is remembered for changes in this chat and for that one command in this folder', async () => {
  const p = project('always'), c = C.create(p.dir, 'ask'); plan({ calls: [FIX, ['write_file', { path: 'new/a.js', content: 'export const a = 1;' }]] }, { calls: [['run', { command: 'npm test --silent' }]] }, { say: 'ok' });
  assert.equal((await talk(c, 'go', () => 'always')).length, 2); assert.equal(c.mode, 'edits'); assert.equal(p.read('new/a.js'), 'export const a = 1;\n');
  const d = C.create(p.dir, 'ask'); plan({ calls: [['run', { command: 'npm test --silent' }]] }, { calls: [['run', { command: 'npm test' }]] }, { say: 'ok' });
  assert.deepEqual((await talk(d, 'test it')).map((x) => x.command), ['npm test']);
});
test('it cannot leave the folder, touch .git, lose a file it has not read, or leave parts out', async () => {
  const p = project('limits', { ...FILES, 'long.txt': 'a line\n'.repeat(300) }); fs.writeFileSync(path.join(temp, 'outside.txt'), 'mine'); fs.symlinkSync(temp, path.join(p.dir, 'link'));
  const c = C.create(p.dir, 'auto'); const tries = [['write_file', { path: '../outside.txt', content: 'x' }], ['write_file', { path: 'link/outside.txt', content: 'x' }], ['write_file', { path: '.git/hooks/pre-commit', content: 'x' }], ['write_file', { path: 'sum.js', content: 'x' }],
    ['edit_file', { path: 'sum.js', old_text: '  return a - b;', new_text: '  // ... rest of the code unchanged' }], ['read_file', { path: '../outside.txt' }], ['run', { command: 'echo x > ../outside.txt' }], ['run', { command: `cat ${path.join(os.homedir(), '.zshrc')} ${path.join(os.homedir(), '.patchling/token')}` }]];
  plan({ calls: tries }, { calls: [['read_file', { path: 'long.txt' }], ['write_file', { path: 'long.txt', content: 'short' }]] }, { say: 'ok' }); await talk(c, 'try');
  assert.equal(fs.readFileSync(path.join(temp, 'outside.txt'), 'utf8'), 'mine'); assert.equal(p.read('sum.js'), FILES['sum.js']); assert.equal(p.read('long.txt').length, 2100);
  const all = c.items.filter((i) => i.kind === 'tool'); assert.equal(all.filter((i) => i.state === 'failed').length, tries.length + 1, JSON.stringify(all.map((i) => [i.text, i.state, i.result?.slice(0, 80)])));
  assert.match(all[3].result, /have not read it/); assert.match(all[4].result, /left code out/); assert.match(all.at(-1).result, /throw most of them away/);
});
test('code that no longer parses goes straight back to the model', async () => {
  const p = project('parse'), c = C.create(p.dir, 'edits'); plan({ calls: [['edit_file', { path: 'sum.js', old_text: '  return a - b;', new_text: '  return (a + b;' }]] }, { calls: [['edit_file', { path: 'sum.js', old_text: '  return (a + b;', new_text: '  return a + b;' }]] }, { say: 'ok' });
  await talk(c, 'fix sum'); assert.match(asked()[1].messages.at(-1).content, /can no longer be read as code[\s\S]*SyntaxError/); assert.match(told(), /^Saved sum\.js\.$/); assert.match(p.read('sum.js'), /return a \+ b;/);
  C.undo(c.id); assert.equal(p.read('sum.js'), FILES['sum.js']); // both changes of one question go together
});
test('undo never overwrites work done since', async () => {
  const p = project('since'), c = C.create(p.dir, 'edits'); plan({ calls: [FIX] }, { say: 'ok' }); await talk(c, 'fix sum');
  fs.appendFileSync(path.join(p.dir, 'sum.js'), '// mine\n'); assert.throws(() => C.undo(c.id), /sum\.js changed after that/); assert.match(p.read('sum.js'), /a \+ b[\s\S]*mine/);
});
test('stopping in the middle keeps the chat usable and the model loaded', async () => {
  const p = project('stop'), c = C.create(p.dir); plan({ say: 'word '.repeat(400), slow: true }, { say: 'Back again.' });
  C.send(c.id, 'talk'); while (!c.items.some((i) => i.kind === 'say')) await new Promise((r) => setTimeout(r, 10)); C.stop(c.id); await c.live.done;
  assert.equal(c.live.busy, false); assert.notEqual(stats.state, 'unloaded'); assert.equal(c.messages.at(-1).role, 'assistant'); assert.ok(!c.items.some((i) => i.kind === 'error'), JSON.stringify(c.items.at(-1)));
  await talk(c, 'go on'); assert.equal(c.items.at(-1).text, 'Back again.');
});
test('a message sent while it works is passed on at the next step', async () => {
  const p = project('queue'), c = C.create(p.dir, 'auto'); plan({ calls: [['run', { command: 'sleep 0.4' }]] }, { say: 'Both done.' });
  C.send(c.id, 'first'); while (!c.items.some((i) => i.kind === 'tool')) await new Promise((r) => setTimeout(r, 10)); C.send(c.id, 'and also this'); assert.equal(c.items.at(-1).waiting, true); await c.live.done;
  assert.equal(told(), 'and also this'); assert.equal(c.items.find((i) => i.text === 'and also this').waiting, false);
});
test('going round in circles ends', async () => {
  const p = project('circles'), c = C.create(p.dir, 'auto'); plan(...Array.from({ length: 12 }, () => ({ calls: [['read_file', { path: 'sum.js' }]] }))); await talk(c, 'look');
  assert.equal(asked().length, 5); assert.match(c.items.at(-1).text, /kept repeating/);
  plan(...Array.from({ length: 12 }, () => ({ calls: [['run', { command: 'node check.js' }]] }))); await talk(c, 'run it'); assert.equal(asked().length, 5);
});
test('a long chat is shortened and goes on', async () => {
  const p = project('long', { ...FILES, 'big.txt': Array.from({ length: 900 }, (_, i) => `line ${i} ${'word '.repeat(14)}`).join('\n') }), c = C.create(p.dir, 'auto');
  settings.maxContext = 9000; unload();
  plan(...Array.from({ length: 5 }, (_, i) => ({ calls: [['read_file', { path: 'big.txt', start_line: 1 + i * 120 }]], read: 1500 + i * 2200 })), { say: 'I read it.' });
  try { await talk(c, 'read all of big.txt'); } finally { settings.maxContext = 24000; unload(); }
  assert.equal(c.items.at(-1).text, 'I read it.', JSON.stringify(c.items.slice(-3))); assert.match(JSON.stringify(c.messages), /Removed to make room|This chat was shortened/);
  plan({ say: '- Read big.txt.\n- Next: nothing.' }, { say: 'Yes.' }); await talk(c, '/compact'); assert.equal(c.messages.length, 3); assert.match(c.messages[1].content, /Your notes from before:\n- Read big\.txt/);
  await talk(c, 'still there?'); assert.equal(c.items.at(-1).text, 'Yes.');
});
test('calls written as text are understood, and broken ones are explained', async () => {
  const p = project('text'), c = C.create(p.dir); plan({ say: 'Let me see.\n<tool_call>\n{"name":"read_file","arguments":{"path":"sum.js"}}\n</tool_call>' }, { calls: [['read_file', '{"path": "sum']] }, { calls: [['teleport', {}]] }, { say: 'ok' });
  await talk(c, 'look'); assert.equal(c.items[1].text, 'Let me see.'); assert.equal(c.items[2].state, 'done'); const m = c.messages.filter((x) => x.role === 'tool').map((x) => x.content); assert.match(m[0], /a - b/); assert.match(m[1], /not valid JSON/); assert.match(m[2], /no tool called teleport/);
});
test('commands that only look are told apart', () => {
  for (const x of ['ls -la', 'git status', 'git log --oneline -5', 'cat a.js | head -20', "git diff 'a b.js'", 'pwd && ls src']) assert.ok(onlyLooks(x), x);
  for (const x of ['ls; rm a', 'cat a > b', 'git commit -m x', 'git diff --output=a', 'ls $(rm a)', 'ls `rm a`', 'cat a || rm a', 'ls & rm a', 'git branch new', 'find . -delete', 'ls\nrm a', 'git log --ext-diff']) assert.ok(!onlyLooks(x), x);
  assert.equal(decide('auto', 'run', { command: 'npm i', internet: true }, ['npm i']), 'ask'); assert.equal(decide('plan', 'run', { command: 'npm i', internet: true }), 'planning'); assert.equal(decide('auto', 'run', { command: 'cat ~/.ssh/id_rsa; ls' }), 'ask'); assert.equal(decide('edits', 'run', { command: 'make' }), 'ask');
});
test('commits work only in a command the person allowed, and git settings and hooks never change', async () => {
  const p = project('git'), tmp = path.join(temp, 'tmp-git'), sh = (c, o) => runIn(p.dir, tmp, c, { timeout: 20000, ...o }); fs.appendFileSync(path.join(p.dir, 'sum.js'), '// more\n');
  assert.notEqual((await sh('git commit -qam two')).code, 0); assert.notEqual((await sh('touch x', { write: false })).code, 0);
  const who = { GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.com' }, r = await sh('git commit -qam two && git checkout -qb side && git log --oneline', { git: true, extra: who }); assert.equal(r.code, 0, r.out); assert.match(r.out, /two[\s\S]*one/);
  for (const x of ['git config core.hooksPath /tmp', 'echo x > .git/hooks/pre-commit', 'echo x > .git/config', 'mkdir -p s/.git/objects', 'mv .git/hooks .git/refs/h', 'rm -rf .git/info']) assert.notEqual((await sh(x, { git: true })).code, 0, x);
});
test('folders without git work, and only project folders can be opened', async () => {
  const p = project('plain', { 'src/a.py': 'x = 1\n', 'node_modules/b/index.js': 'x = 2\n', 'readme.md': 'hello\n' }, false);
  assert.deepEqual((await listFiles(p.dir)).sort(), ['readme.md', 'src/a.py']); assert.equal(await search(p.dir, { pattern: 'x = ' }), 'src/a.py:1:x = 1'); assert.match(await search(p.dir, { pattern: 'hello', path: 'gone.js' }), /Searched the whole project\.\nreadme/);
  for (const f of ['/', os.homedir(), path.dirname(os.homedir()), path.join(os.homedir(), 'Library'), '/etc', '/usr/bin', path.join(temp, 'nope')]) assert.throws(() => checkFolder(f), undefined, f); assert.equal(checkFolder(p.dir), p.dir);
});
test('streamed answers are put together, and a broken stream is an error', async () => {
  const s = (...l) => Readable.from(l.map((x) => (typeof x === 'string' ? x : `data: ${JSON.stringify(x)}\n\n`))), d = (delta, finish_reason = null) => ({ choices: [{ delta, finish_reason }] }), seen = [];
  const r = await gather(s(d({ reasoning: 'hm' }), 'data: {"choices":[{"delta":{"con', 'tent":"hi"}}]}\n', d({ tool_calls: [{ index: 0, id: 'a', function: { name: 'run', arguments: '{"a"' } }] }), d({ tool_calls: [{ index: 0, function: { arguments: ':1}' } }] }), d({}, 'tool_calls'), 'data: [DONE]\n'), (x) => seen.push(x));
  assert.deepEqual(r.choices[0].message, { role: 'assistant', content: 'hi', reasoning_content: 'hm', tool_calls: [{ id: 'a', type: 'function', function: { name: 'run', arguments: '{"a":1}' } }] }); assert.equal(seen.length, 4);
  await assert.rejects(gather(s(d({ content: 'half' })), () => {}), /stopped in the middle/);
});
test('only one app has a model loaded at a time', () => {
  const file = path.join(HOME, 'model.turn'); T.give(); fs.rmSync(file, { force: true }); const other = spawn('node', ['-e', 'setTimeout(()=>{},20000)']);
  try { assert.ok(T.take('Patchling Code')); assert.equal(T.taken(), ''); T.give(); fs.writeFileSync(file, JSON.stringify({ app: 'Patchling', pid: other.pid })); assert.equal(T.taken(), 'Patchling'); assert.equal(T.take('Patchling Code'), false); T.give(); assert.ok(fs.existsSync(file)); }
  finally { other.kill('SIGKILL'); }
  fs.writeFileSync(file, JSON.stringify({ app: 'Patchling', pid: 999999 })); assert.ok(T.take('Patchling Code')); T.give(); assert.ok(!fs.existsSync(file));
});
test('the room for a chat follows what the model really used', () => {
  const m = path.join(bin, 'fake.gguf'), max = settings.maxContext; settings.maxContext = 32000;
  try { assert.equal(room(m), 0); assert.ok(learn(m, 'llama_context: n_ctx                 = 16384\nn_ctx_train = 131072\nMTL0 KV buffer size =   384.00 MiB\nMTL0 KV buffer size =    18.00 MiB')); assert.equal(room(m, 8), 32000); assert.ok(room(m, 1.2) < 10000); } finally { settings.maxContext = max; }
});
