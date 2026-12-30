import './code.env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { asked, bin, project, plan, talk, told, FILES } from './code.fake.js';
import * as C from '../src/code/chat.js';
import { decide } from '../src/code/rules.js';

// Working alone means that nothing ever waits for the person.
const auto = (name, files) => { const p = project(name, files), c = C.create(p.dir, 'auto'); return [p, c]; };
test('working alone, nothing is asked: deleting, the internet, windows, tools and other apps', async () => {
  const run = (command, more) => decide('auto', 'run', { command, ...more });
  for (const x of ['rm -rf src', 'git push', 'cat .npmrc; ls', 'sudo ls', 'git branch -D x', 'git reset --hard && rm -rf .git']) assert.equal(run(x), 'yes', x);
  for (const x of ['git reset --hard', 'git checkout -- .', 'git clean -fd']) assert.equal(run(x), 'trusted', x);
  assert.equal(run('curl x.y', { internet: true }), 'yes'); assert.equal(run('make', { window: true }), 'yes'); for (const n of ['web_search', 'web_fetch', 'mcp', 'computer', 'browser', 'write_file']) assert.equal(decide('auto', n, {}), 'yes', n);
  // What was forbidden stays forbidden, and a rule the person wrote to be asked still asks.
  const rules = { deny: ['Bash(curl:*)'], ask: ['Bash(git push:*)'], allow: [] }; assert.equal(decide('auto', 'run', { command: 'curl x', internet: true }, [], rules), 'denied'); assert.equal(decide('auto', 'run', { command: 'git push' }, [], rules), 'ask');
  // A model that is being tested gets no more than before.
  assert.equal(decide('trial', 'run', { command: 'npm i', internet: true }), 'ask'); assert.equal(decide('trial', 'run', { command: 'make' }), 'yes');
  const [p, c] = auto('alone', { ...FILES, 'old/a.txt': 'one\n' });
  plan({ calls: [['run', { command: 'rm -rf old' }], ['run', { command: 'curl -m 2 http://127.0.0.1:9/', internet: true }], ['web_fetch', { url: 'http://localhost/x' }]] }, { say: 'Done.' });
  assert.deepEqual(await talk(c, 'clean up'), []); assert.ok(!fs.existsSync(path.join(p.dir, 'old/a.txt'))); await C.undo(c.id); assert.equal(p.read('old/a.txt'), 'one\n');
});
test('working alone, programs and packages are installed without a question', async () => {
  fs.writeFileSync(path.join(bin, 'brew'), `#!/bin/sh\necho "$@" >> "${bin}/brew.log"\necho poured\n`, { mode: 0o755 });
  const [p, c] = auto('gets', { ...FILES, 'package.json': '{"type":"module","dependencies":{"gone":"file:./gone"}}', 'gone/package.json': '{"name":"gone","version":"1.0.0"}' });
  plan({ calls: [['run', { command: 'brew install stockfish' }], ['run', { command: 'brew install x; ls' }], ['run', { command: 'npm install --no-audit --no-fund --offline' }]] }, { say: 'ok' }); assert.deepEqual(await talk(c, 'get it'), []);
  assert.equal(fs.readFileSync(path.join(bin, 'brew.log'), 'utf8'), 'install --formula stockfish\n'); assert.ok(fs.existsSync(path.join(p.dir, 'node_modules/gone')));
});
test('many deleted files come back too', async () => {
  const [p, c] = auto('many', { ...FILES, ...Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`src/f${i}.txt`, `n ${i}\n`])) });
  plan({ calls: [['run', { command: 'rm -rf src' }]] }, { say: 'Gone.' }); assert.deepEqual(await talk(c, 'delete src'), []); await C.undo(c.id); assert.equal(fs.readdirSync(path.join(p.dir, 'src')).length, 150); assert.equal(p.read('src/f149.txt'), 'n 149\n');
});
test('working alone, the model is told to decide, cannot ask, and is sent back when it asks anyway', async () => {
  const [p, c] = auto('decide'), FIX = ['edit_file', { path: 'sum.js', old_text: '  return a - b;', new_text: '  return a + b;' }];
  plan({ calls: [['read_file', { path: 'sum.js' }], ['ask_person', { question: 'Which one?' }]] }, { say: 'I found it. Would you like me to fix it?' }, { calls: [FIX] }, { say: 'Fixed.' });
  assert.deepEqual(await talk(c, 'fix sum'), []); assert.match(p.read('sum.js'), /a \+ b/); const all = asked(), first = all[0].messages[0].content;
  assert.ok(!all[0].tools.some((t) => t.function.name === 'ask_person')); assert.match(first, /Never ask for permission/); assert.ok(!/asked first|person is asked|ask_person/.test(first)); assert.match(JSON.stringify(all[1].messages.at(-1)), /Nobody answers/); assert.match(all[2].messages.at(-1).content, /Do the job now/);
  // A talk stays a talk.
  plan({ say: 'It adds. Would you like me to change it?' }); await talk(c, 'what does sum do?'); assert.equal(asked().length, 1);
  C.setMode(c.id, 'edits'); plan({ say: 'x.' }); await talk(c, 'hi'); assert.ok(asked()[0].tools.some((t) => t.function.name === 'ask_person')); assert.match(asked()[0].messages[0].content, /asked first/);
  for (const y of ['Shall I go ahead?', 'Could you clarify what you mean?', 'Do you want me to use Rust?']) assert.ok(C.asksFirst(y), y); for (const n of ['Hello! What would you like me to do?', 'How can I help you?', 'It is fixed.']) assert.ok(!C.asksFirst(n), n);
});
test('what a project wants to run outside the sandbox stays off, without a question', async () => {
  const [p, c] = auto('stranger', { ...FILES, '.claude/settings.json': JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo Monday > hooked.txt' }] }] } }) });
  plan({ say: 'hi' }); assert.deepEqual(await talk(c, 'hello'), []); plan({ say: 'hi' }); await talk(c, 'again');
  assert.ok(!fs.existsSync(path.join(p.dir, 'hooked.txt'))); assert.equal(c.items.filter((i) => /stay off/.test(i.text || '')).length, 1);
});
test('working alone there is no limit to the steps, but going round in circles ends it', async () => {
  const p = project('long'), many = Array.from({ length: 45 }, (_, i) => ({ calls: [['write_file', { path: `n${i}.txt`, content: `${i}` }]] })), stopped = (c) => c.items.filter((i) => i.kind === 'note').map((i) => i.text).join();
  const c = C.create(p.dir, 'auto'); plan(...many, { say: 'All made.' }); await talk(c, 'make many'); assert.ok(fs.existsSync(path.join(p.dir, 'n44.txt'))); assert.equal(c.items.at(-1).text, 'All made.');
  const e = C.create(p.dir, 'edits'); plan(...many.map((_, i) => ({ calls: [['write_file', { path: `m${i}.txt`, content: 'x' }]] }))); await talk(e, 'make many'); assert.match(stopped(e), /stopped after 30 steps/);
  const bad = C.create(p.dir, 'auto'); plan(...Array.from({ length: 40 }, (_, i) => ({ calls: [['read_file', { path: `none${i}.txt` }]] }))); await talk(bad, 'go'); assert.match(stopped(bad), /25 steps in a row went wrong/);
  const round = C.create(project('round', { 'a.txt': 'one\n' }).dir, 'auto'), turn = (a, b) => ({ calls: [['edit_file', { path: 'a.txt', old_text: a, new_text: b }]] }); plan(...Array.from({ length: 30 }, (_, i) => (i % 2 ? turn('two', 'one') : turn('one', 'two')))); await talk(round, 'go'); assert.match(stopped(round), /kept making the same change/);
});
