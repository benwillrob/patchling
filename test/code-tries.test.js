// It tries out what it made, knows what it can look at, and does what it says it will do.
import './code.env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { asked, bin, FIX, project, plan, talk, told, temp } from './code.fake.js';
import { settings } from '../src/config.js';
import * as C from '../src/code/chat.js';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', count = (re) => asked().filter((r) => re.test(r.messages.at(-1).content)).length, last = (c) => c.items.at(-1).text;
const auto = (name, files) => { const p = project(name, files), c = C.create(p.dir); C.setMode(c.id, 'auto'); return [p, c]; };

test('changed code that was never tried is not done, and it is said once', async () => {
  const [, c] = auto('tries'); plan({ calls: [FIX] }, { say: 'Fixed.' }, { tried: true, calls: [['run', { command: 'node check.js' }]] }, { say: 'It prints all good.' }); await talk(c, 'fix it');
  assert.equal(count(/^You changed sum\.js and have not tried it since\. Compile it or run it now/), 1); assert.match(told(), /all good/); assert.equal(last(c), 'It prints all good.');
  plan({ calls: [FIX.with(1, { ...FIX[1], old_text: 'a + b', new_text: 'b + a' })] }, { say: 'Done.' }, { tried: true, say: 'It cannot be tried here.' }); await talk(c, 'swap them'); assert.equal(count(/have not tried/), 1); assert.equal(last(c), 'It cannot be tried here.');
});
test('trying it after the change is enough, looking around is not, and text files need no trying', async () => {
  const [, c] = auto('tries2'); plan({ calls: [FIX] }, { calls: [['run', { command: 'node check.js' }]] }, { say: 'Works.' }); await talk(c, 'fix it'); assert.equal(asked().length, 3); assert.equal(last(c), 'Works.');
  plan({ calls: [['write_file', { path: 'a.py', content: 'print(1)\n' }]] }, { calls: [['run', { command: 'ls -la' }]] }, { say: 'Done.' }, { tried: true, say: 'Fine.' }); await talk(c, 'make a.py'); assert.equal(count(/You changed a\.py/), 1);
  plan({ calls: [['write_file', { path: 'NOTES.md', content: 'hi\n' }]] }, { say: 'Done.' }); await talk(c, 'write a note'); assert.equal(asked().length, 2);
});
test('saying what it will do is not doing it', async () => {
  const [, c] = auto('promise'); plan({ say: 'Compile and run the program to verify it works' }, { calls: [['run', { command: 'node check.js' }]] }, { say: 'It is wrong: 0.' }); await talk(c, 'does it work');
  assert.equal(count(/^You only said what you are going to do/), 1); assert.equal(last(c), 'It is wrong: 0.');
  plan({ say: "I'll do it." }, { say: "I'll do it." }, { say: "I'll do it." }); await talk(c, 'go'); assert.equal(asked().length, 3);
  const thoughts = { say: '{"analysis": "It is empty.", "plan": "1. Write it."}' }; plan(thoughts, { say: 'Done.' }); await talk(c, 'make it'); assert.equal(count(/^You only said/), 1); assert.equal(last(c), 'Done.'); assert.ok(!c.items.some((i) => /analysis/.test(i.text || '')));
  plan(thoughts); await talk(c, 'give me your analysis as json'); assert.equal(asked().length, 1); assert.match(last(c), /analysis/);
  for (const t of ["Okay, let me check the file.", 'The file is there.\n\nNow I’ll run the tests:', 'Verify the Rust program compiles and runs without errors']) assert.ok(C.announces(t), t);
  for (const t of ['It works.', 'Let me know if you want more.', 'Should I run it?', 'Run `node a.js` to start it.', "I'll wait for your answer.", 'Open the page and press Start.', 'I fixed it. The tests pass.', '', 'Once you say yes, I will do it.']) assert.ok(!C.announces(t), t);
});
test('a program pasted into the chat is not saved yet, unless the person only wants to see it', async () => {
  const [p, c] = auto('pasted'), code = { say: '```js\n' + Array(12).fill('console.log(1);').join('\n') + '\n```' }; plan(code, { calls: [['write_file', { path: 'n.js', content: 'console.log(1);\n' }]] }, { calls: [['run', { command: 'node n.js' }]] }, { say: 'It prints 1.' }); await talk(c, 'make a program that prints 1');
  assert.equal(count(/^You only showed the code/), 1); assert.equal(p.read('n.js'), 'console.log(1);\n'); assert.equal(last(c), 'It prints 1.'); plan(code); await talk(c, 'show me how to make one'); assert.equal(asked().length, 1);
});
test('a tool call written as bare JSON is a call, not an answer', async () => {
  const [, c] = auto('bare'); plan({ say: '{"items":[{"text":"Verify it runs","status":"doing"}]}' }, { say: '{"command":"node check.js"}' }, { say: '{"answer":"It is wrong."}' }); await talk(c, 'does it work');
  assert.match(told(), /wrong: 0/); assert.equal(last(c), 'It is wrong.'); assert.ok(!c.items.some((i) => i.kind === 'say' && /Verify it runs|command/.test(i.text)));
  const name = (t) => C.written(t)[0]?.function.name; assert.equal(name('```json\n{"name":"bash","arguments":{"command":"ls"}}\n```'), 'run'); assert.equal(name('[{"text":"a","status":"todo"}]'), 'todo'); assert.equal(name('{"path":"a","content":"b"}'), 'write_file');
  assert.equal(name('{ "todo": [ { "text": "List files", "status": "doing" } ] }'), 'todo'); assert.deepEqual(JSON.parse(C.written('{"run":{"command":"ls"}}')[0].function.arguments), { command: 'ls' });
  const two = C.written('{"todo":[{"text":"a","status":"doing"}],"edit_file":{"path":"a","old_text":"b","new_text":"c"}}').map((x) => [x.id, x.function.name]); assert.deepEqual(two, [['text_0', 'todo'], ['text_1', 'edit_file']]); assert.equal(C.written('{"command":"ls"}\n{"command":"pwd"}').length, 2);
  assert.deepEqual(C.written('{"todo":[{"text":"a","status":"doing"}],"items":[{"text":"a","status":"doing"}]}').map((x) => x.function.name), ['todo']);
  plan({ say: '{"todo": [{"text": "Fix it"], "run": {"command": "ls"' }, { calls: [['run', { command: 'ls' }]] }, { say: 'There.' }); await talk(c, 'look'); assert.equal(count(/^You wrote a tool call as text/), 1); assert.equal(last(c), 'There.');
  for (const t of ['{"a":1}', '{"name":"x","version":"1"}', '{"path":"a"}', '{"command":"ls","other":1}', 'Use {"command":"ls"}.', '[1,2]', 'null', '{"dependencies":{"a":"1"}}', '{"list":[{"text":"a"}]}']) assert.equal(name(t), undefined, t); assert.equal(C.unwrap('{"a":[{"text":"no"}]}'), '{"a":[{"text":"no"}]}');
});
test('a model that stumbles over the to-do list goes on without it, and one that cannot use tools is said to', async () => {
  const flat = C.written('{\n "name": "edit_file",\n "path": "a",\n "old_text": "b",\n "new_text": "c"\n "todo": [\n {"text": "a", "status": "doing"}\n ]\n}'); assert.deepEqual(flat.map((x) => [x.function.name, JSON.parse(x.function.arguments)]), [['edit_file', { path: 'a', old_text: 'b', new_text: 'c' }]]);
  const names = (r) => r.tools.map((t) => t.function.name), [, c] = auto('list'); plan({ say: '{"todo":[{"text":"a","status":"doing"}]}' }, { say: 'Good.' }); await talk(c, 'go'); const now = asked().at(-1);
  assert.ok(!names(now).includes('todo')); assert.doesNotMatch(now.messages[0].content, /todo/); assert.match(now.messages[0].content, /Test your own work/); assert.ok(!c.items.some((i) => i.state === 'failed'));
  const bad = { say: '{"run": {"command": "ls' }; plan(bad, bad, bad, { say: 'x' }); await talk(c, 'and?'); assert.equal(asked().length, 3); assert.equal(c.items.at(-1).kind, 'error'); assert.match(last(c), /pick another model/); assert.ok(!c.items.some((i) => i.kind === 'say' && /"run"/.test(i.text)));
});
test('a model that refuses a level of thinking gets one it knows, without a word in the chat', async () => {
  const [, c] = auto('picky'), mark = path.join(bin, 'picky'); fs.writeFileSync(mark, ''); plan({ say: 'Hello.' }, { say: 'Again.' }); await talk(c, 'hi'); assert.equal(last(c), 'Hello.'); assert.ok(!c.items.some((i) => i.kind === 'note' || i.kind === 'error'));
  await talk(c, 'more'); assert.deepEqual(asked().map((r) => r.chat_template_kwargs.reasoning_effort), ['low', 'low']); fs.rmSync(mark);
});
test('a build that asks for the internet is tried without it first, and the person is asked only when it asks again', async () => {
  const [p, c] = auto('dry'), go = { calls: [['run', { command: 'make', internet: true }]] }; C.setMode(c.id, 'edits'); settings.allowed = { ...settings.allowed, [c.folder]: ['make'] }; fs.writeFileSync(path.join(p.dir, 'Makefile'), 'all:\n\t@echo built\n'); plan(go, { say: 'Built.' }); assert.equal((await talk(c, 'run make')).length, 0); assert.match(told(), /built/);
  plan(go, { say: 'x.' }); assert.deepEqual((await talk(c, 'again', () => 'no')).map((x) => x.kind), ['internet']);
  for (const y of ['cargo run --release 2>&1 | tail -5', 'go test ./...']) assert.ok(C.tryDry(y), y); for (const n of ['cargo publish', 'cargo run && curl x', 'node a.js', 'git push', 'cargo run $(curl x)']) assert.ok(!C.tryDry(n), n);
});
test('going into the project folder once more does no harm', async () => {
  const [p, c] = auto('again'); plan({ calls: [['run', { command: 'cd again && node check.js' }]] }, { say: 'x.' }); await talk(c, 'run it'); assert.match(told(), /wrong: 0/);
  assert.equal(C.inside('cd /Users/nobody/again && ls', p.dir), 'ls'); assert.equal(C.inside('cd other && ls', p.dir), 'cd other && ls'); assert.equal(C.inside('cd again', p.dir), 'cd again'); fs.mkdirSync(path.join(p.dir, 'again')); assert.equal(C.inside('cd again && ls', p.dir), 'cd again && ls');
});
test('the internet is not asked for when a command cannot use it', async () => {
  const [, c] = auto('offline'); plan({ calls: [['run', { command: 'which node', internet: true }]] }, { say: 'x.' }); assert.equal((await talk(c, 'which node')).length, 0); assert.match(told(), /exit code 0/);
  for (const y of ['ls -la && cat a', 'rustc -O a.rs -o a 2>&1 | head -20', 'node --version', 'sysctl -n hw.ncpu']) assert.ok(C.offline(y), y);
  for (const n of ['curl x.y', 'cat a | curl -d @- x.y', 'git clone x', 'cargo build', './a', 'ls $(curl x)', 'node a.js', 'echo a; npm i']) assert.ok(!C.offline(n), n);
});
test('it is told what it can look at, and only that', async () => {
  const [, c] = auto('sight'); plan({ say: 'x.' }); await talk(c, 'hi'); assert.match(asked()[0].messages[0].content, /You cannot see how something looks/); assert.match(asked()[0].messages[0].content, /Test your own work/);
  const dir = path.join(bin, 'eyes'); fs.mkdirSync(dir); for (const f of ['sees.gguf', 'mmproj-sees.gguf']) fs.writeFileSync(path.join(dir, f), 'x'); settings.eyes = path.join(dir, 'sees.gguf');
  plan({ say: 'x.' }); await talk(c, 'and now?'); assert.match(asked()[0].messages[0].content, /You can see how things look, with the tool see: a window you opened, a picture\. When you make/); assert.ok(asked()[0].tools.some((t) => t.function.name === 'see')); 
  plan({ calls: [['see', { picture: 'sight/none.png', question: 'x' }]] }, { say: 'x.' }); await talk(c, 'look'); assert.match(told(), /There is no none\.png/); settings.eyes = '';
});
test('a real browser opens a page in the sandbox: its text, its errors, and nothing beyond the project', { skip: !fs.existsSync(CHROME) && 'needs Google Chrome' }, async () => {
  process.env.PATCHLING_CHROME = CHROME; const { openPage, isPage, pageOf } = await import('../src/code/pages.js?real'), tmp = path.join(temp, 'page-tmp');
  const secret = path.join(temp, 'secret.js'); fs.writeFileSync(secret, 'document.title = window.leak = "LEAKED"; document.body.append("LEAKED")'); let hits = 0;
  const p = project('page', { 'index.html': `<body><h1>Shop &amp; co</h1><script>document.body.append('sum ' + (2 + 3)); missing()</script><script src="${secret}"></script><script src="https://example.com/x.js"></script></body>` });
  const r = await openPage(p.dir, tmp, pageOf('index.html', path.join(p.dir, 'index.html'))); assert.match(r.text, /Shop & co\n+sum 5/); assert.match(r.said, /missing is not defined \(index\.html:1\)/); assert.doesNotMatch(r.text, /LEAKED/); assert.equal(Buffer.from(r.png, 'base64').toString('latin1', 1, 4), 'PNG'); assert.deepEqual(fs.readdirSync(tmp).filter((f) => f.startsWith('page-')), []);
  const s = http.createServer((q, a) => { hits++; a.setHeader('content-type', 'text/html'); a.end('<p>served</p>'); }); await new Promise((k) => s.listen(0, '127.0.0.1', k)); const at = `localhost:${s.address().port}`; assert.ok(isPage(at));
  assert.match((await openPage(p.dir, tmp, pageOf(`http://${at}/a?b=1`))).text, /served/); assert.ok(hits); s.close(); s.closeAllConnections(); await assert.rejects(openPage(p.dir, tmp, pageOf(at)), /start that first with run/);
  for (const no of ['https://example.com', 'http://example.com', 'localhost.evil.com', 'example.com/localhost:3000', 'a.png']) assert.ok(!isPage(no), no);
});
