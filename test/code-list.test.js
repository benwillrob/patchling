// The to-do list keeps up with the work, and a file that is too long for one answer does not end the chat.
import './code.env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { asked, plan, project, talk } from './code.fake.js';
import { settings } from '../src/config.js';
import { unload } from '../src/model.js';
import * as C from '../src/code/chat.js';

const auto = (name) => { const p = project(name), c = C.create(p.dir); C.setMode(c.id, 'auto'); return [p, c]; }, states = (c) => C.view(c.id).todos.map((t) => t.status).join(' '), LIST = ['todo', { items: [{ text: 'One', status: 'doing' }, { text: 'Two', status: 'todo' }, { text: 'Three', status: 'todo' }] }];
const run = (n) => ['run', { command: `echo ${n}` }], sent = (re) => asked().filter((r) => re.test(r.messages.at(-1).content)).length, tick = (...n) => ['todo', { done: n }];

test('a step is ticked off by its number, and the next one is then being done', async () => {
  const [, c] = auto('tick'); plan({ calls: [LIST] }, { calls: [tick(1)] }, { say: 'So far.' }); await talk(c, 'go'); assert.equal(states(c), 'done doing todo');
  plan({ calls: [['todo', { done: 2 }]] }, { calls: [['todo', { done: '3' }]] }, { say: 'All done.' }); await talk(c, 'on'); assert.equal(states(c), 'done done done');
  const [, d] = auto('tick2'); plan({ calls: [tick(1)] }, { say: 'x' }); await talk(d, 'go'); assert.match(asked().at(-1).messages.at(-1).content, /^Error: Give items/);
});
test('it is reminded of its list while it works, and once before it stops', async () => {
  const [, c] = auto('remind'); plan({ calls: [LIST] }, { calls: [run(1)] }, { calls: [run(2)] }, { calls: [run(3)] }, { calls: [tick(1)] }, { calls: [run(4)] }, { say: 'Finished.' }, { calls: [tick(2, 3)] }, { say: 'Finished.' }); await talk(c, 'go');
  assert.equal(sent(/\[Your to-do list, which the person sees:\n1\. One \(doing now\)\n2\. Two \(to do\)/), 1); assert.equal(sent(/^Your to-do list is not finished:\n1\. One \(done\)\n2\. Two \(doing now\)/), 1); assert.equal(states(c), 'done done done');
  plan({ calls: [LIST] }, { calls: [run(5)] }, { say: 'Stuck.' }, { say: 'Two cannot be done.' }); await talk(c, 'again'); assert.equal(sent(/^Your to-do list is not finished/), 1); // said once, not for ever
  plan({ say: 'Four.' }); await talk(c, 'what is 2 + 2?'); assert.equal(asked().length, 1); // a question is just answered
  plan({ calls: [run(6)] }, { say: 'Which colour do you want?' }); await talk(c, 'go on'); assert.equal(asked().length, 2);
});
test('after the chat was shortened it still knows its list, and is reminded at the next step', async () => {
  const [, c] = auto('compact'); plan({ calls: [LIST] }, { calls: [run(1)] }, { say: 'One is done. Shall I go on?' }); await talk(c, 'go'); assert.equal(states(c), 'doing todo todo');
  plan({ say: 'Done: One.\nNext: Two.' }); await talk(c, '/compact'); const first = c.messages[1].content; assert.match(first, /Your to-do list, which the person sees:\n1\. One \(doing now\)\n2\. Two \(to do\)\n3\. Three \(to do\)\nThis list is still in use, so do not make a new one\. First tick off with todo/);
  plan({ calls: [run(2)] }, { calls: [tick(1, 2)] }, { calls: [run(3)] }, { calls: [tick(3)] }, { say: 'Finished.' }); await talk(c, 'go on'); assert.match(asked()[1].messages.at(-1).content, /\[Your to-do list, which the person sees:\n1\. One \(doing now\)/); assert.equal(sent(/\[Your to-do list, which/), 1); assert.equal(states(c), 'done done done');
  plan({ say: 'All done.' }); await talk(c, '/compact'); assert.match(c.messages[1].content, /3\. Three \(done\)/); assert.doesNotMatch(c.messages[1].content, /still in use/); // nothing left to tick off
});
test('told about an unfinished list before the chat was shortened in the middle of its work, it is told again after', async () => {
  const [, c] = auto('compact2'); settings.maxContext = 9000; unload();
  try { plan({ calls: [LIST] }, { calls: [run(1)] }, { say: 'Finished.' }, { calls: [run(2)], read: 8500 }, { say: 'Done: One.' }, { say: 'Finished.' }, { calls: [tick(1, 2, 3)] }, { say: 'Finished.' }); await talk(c, `go ${'word '.repeat(2000)}`); } finally { settings.maxContext = 24000; unload(); }
  assert.ok(c.items.some((i) => /The chat was shortened/.test(i.text)), JSON.stringify(c.items.map((i) => i.text))); assert.equal(sent(/^Your to-do list is not finished/), 2); assert.equal(states(c), 'done done done');
});
test('a file that was cut off half way is not kept in the chat as a broken call', async () => {
  const [p, c] = auto('cut'); plan({ calls: [['write_file', '{"content":"a { color: red; }\\nb {']], finish: 'length' }, { calls: [['write_file', { path: 'a.txt', content: 'one\n' }]] }, { calls: [['edit_file', { path: 'a.txt', old_text: '', new_text: 'two\n' }]] }, { say: 'Saved.' }); await talk(c, 'write it');
  assert.equal(sent(/cut off, so nothing was saved\. Write the first part/), 1); assert.match(p.read('a.txt'), /^one\n+two\n$/); assert.equal(c.items.at(-1).text, 'Saved.'); assert.ok(!c.items.some((i) => i.kind === 'error' || i.kind === 'note')); assert.equal(asked()[0].max_tokens > 5000, true);
  c.messages.find((m) => m.tool_calls).tool_calls[0].function.arguments = '{"content":"half'; plan({ say: 'Fine.' }); await talk(c, 'still there?'); assert.equal(c.items.at(-1).text, 'Fine.'); // chats from before are repaired
});
