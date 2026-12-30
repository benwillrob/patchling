// Making a long chat shorter: what goes first, what stays, and what the model has to go on afterwards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { asked, project, plan, talk, FILES, FIX } from './code.fake.js';
import { settings } from '../src/config.js';
import { unload } from '../src/model.js';
import { sizeOf } from '../src/memory.js';
import * as C from '../src/code/chat.js';
import { digest, facts, pack, tail, trim, unpack } from '../src/code/shrink.js';

let n = 0; const step = (name, args, content) => { const id = `k${n++}`; return [{ role: 'assistant', content: '', reasoning_content: 'hm', tool_calls: [{ id, function: { name, arguments: JSON.stringify(args) } }] }, { role: 'tool', tool_call_id: id, content }]; };
const START = [{ role: 'system', content: 's' }, { role: 'user', content: 'do it' }], big = (w) => `${w} `.repeat(400);

test('results that a newer one replaced go first, then the oldest, and the newest stay whole', () => {
  const m = [...START, ...step('read_file', { path: 'a.js' }, big('old')), ...step('read_file', { path: 'a.js', start_line: 121 }, big('other')), ...step('read_file', { path: 'a.js', start_line: 1 }, big('new')), ...step('search', { pattern: 'x' }, big('last'))];
  let before = sizeOf(m); assert.equal(trim(m, 10, () => sizeOf(m) < before - 200), true);
  assert.equal(m[3].content, '[Removed to make room: read_file a.js from line 1. A newer result is further down.]'); assert.equal(m[5].content, big('other')); assert.equal(m[7].content, big('new'));
  assert.ok(!m[2].reasoning_content && m[8].reasoning_content); assert.deepEqual(m[2].tool_calls[0].function, { name: 'read_file', arguments: '{"path":"a.js"}' });
  assert.equal(trim(m, 10, () => false), false); assert.match(m[5].content, /from line 121\. Look again/); assert.match(m[7].content, /^\[Removed/); assert.equal(m[9].content, big('last'));
});
test('of a command, what went wrong and how it ended is kept', () => {
  const out = `${'ok fine\n'.repeat(300)}TypeError: x is not a function\n${'ok fine\n'.repeat(300)}2 passed, 1 failed\nexit code 1`;
  assert.equal(digest(out), 'TypeError: x is not a function\nok fine\n2 passed, 1 failed\nexit code 1'); const m = [...START, ...step('run', { command: 'npm test' }, out), ...step('search', { pattern: 'y' }, 'z')];
  trim(m, 1, () => false); assert.match(m[3].content, /run npm test\. The lines that matter:\]\nTypeError: x is not a function[\s\S]*exit code 1$/); assert.match(facts(m, ['Fix it, but keep the name']), /- Fix it, but keep the name\n\nThe last commands and how they ended:\n\$ npm test\nTypeError/);
});
test('the newest messages kept word for word never start with a result without its call', () => {
  const m = [...START, ...step('run', { command: 'a' }, big('a')), ...step('run', { command: 'b' }, 'b')]; assert.deepEqual(tail(m, 200), m.slice(4)); assert.deepEqual(tail(m, 1), []); assert.deepEqual(tail(m, 1e6), m.slice(2));
  assert.equal(unpack([{}, { content: `x\n${pack('- a\n- b')}\n\nmore` }]), '- a\n- b'); assert.equal(unpack([{}, { content: pack('') }]), ''); assert.equal(unpack(START), '');
});
test('notes are brought up to date instead of started over, and are not lost when the model writes none', async () => {
  const p = project('notes'), c = C.create(p.dir, 'auto'); plan({ calls: [FIX] }, { say: 'Fixed.' }); await talk(c, 'fix sum, never rename it');
  plan({ say: 'Goal: fix sum.' }); await talk(c, '/compact'); assert.doesNotMatch(asked()[0].messages.at(-1).content, /Bring them up to date/); assert.match(c.messages[1].content, /Goal: fix sum\.[\s\S]*What the person said, oldest first:\n- fix sum, never rename it[\s\S]*Files changed so far: sum\.js/); assert.doesNotMatch(c.messages[1].content, /- \/compact/);
  plan({ say: 'Hi.' }); await talk(c, 'hello'); plan({ say: '' }); await talk(c, '/compact'); assert.match(asked()[0].messages.at(-1).content, /Bring them up to date/); assert.equal(unpack(c.messages), 'Goal: fix sum.');
});
test('after shortening by itself it goes on with its newest steps, and still knows the files in them', async () => {
  const p = project('goon', { ...FILES, 'long.txt': `${'word '.repeat(20)}\n`.repeat(100) }), c = C.create(p.dir, 'auto'); settings.maxContext = 9000; unload();
  // Long answers cannot be removed by rule, so notes are needed.
  plan(...Array.from({ length: 4 }, () => ({ say: big('talk').repeat(4), calls: [['search', { pattern: 'sum' }]], read: 2000 })), { calls: [['read_file', { path: 'sum.js' }]], read: 8600 }, { say: 'Next: fix it.' }, { calls: [FIX] }, { say: 'Done.' });
  try { await talk(c, 'fix sum'); } finally { settings.maxContext = 24000; unload(); }
  assert.equal(c.epoch, 1); assert.match(p.read('sum.js'), /a \+ b/); assert.equal(c.items.at(-1).text, 'Done.'); assert.equal(c.messages[2].role, 'assistant'); assert.match(c.messages[1].content, /Next: fix it\.[\s\S]*Carry on with what the person asked last:\nfix sum/);
});
