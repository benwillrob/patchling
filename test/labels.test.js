// Models that write their thoughts and tools into one text, with labels.
import test from 'node:test';
import assert from 'node:assert/strict';
import { gatherer, labelled, tidy } from '../src/labels.js';

const read = (text, size) => { const live = { thought: '', text: '' }, g = gatherer((d) => { for (const k in d) live[k] += d[k]; }); for (let i = 0; i < text.length; i += size) g.push(text.slice(i, i + size)); return { live, ...g.end() }; };
const all = (text, check) => { for (const size of [1, 2, 3, 7, 1000]) check(read(text, size), size); };
const MUSE = 'to=self<|message|>Empty folder. a < b?<|eom|><|start|>assistant to=commentary<|message|>Building it.<|eom|><|start|>assistant to=todo<|message|><|eom|><|start|>assistant to=run<|message|>';
test('thoughts of Muse Glimmer stay out of its answer, however the text arrives', () => {
  all(MUSE, (r, n) => { assert.equal(r.content, 'Building it.', n); assert.equal(r.thought, 'Empty folder. a < b?'); assert.deepEqual(r.live, { thought: r.thought, text: r.content }); assert.deepEqual(r.calls, []); });
  all('to=self<|message|>Hm<|eom|><|start|>assistant to=commentary<|message|>One.<|eom|><|start|>assistant to=user<|message|>Two.<|eot|>', (r) => assert.equal(r.content, 'One.\n\nTwo.'));
  all('to=self<|message|>It never got furth', (r) => { assert.equal(r.content, ''); assert.equal(r.thought, 'It never got furth'); });
});
test('other labels, and tools the server did not see', () => {
  all('<|channel|>analysis<|message|>Hm<|end|><|start|>assistant<|channel|>final<|message|>Hi<|return|>', (r) => { assert.equal(r.content, 'Hi'); assert.equal(r.thought, 'Hm'); });
  all('<|start|>assistant to=functions.run<|channel|>commentary<|message|>{"command":"ls"}<|call|>', (r) => { assert.equal(r.content, ''); assert.deepEqual(r.calls.map((c) => c.function), [{ name: 'run', arguments: '{"command":"ls"}' }]); });
  all('<think>\nHm\n</think>\n\nHi', (r) => { assert.equal(r.content, 'Hi'); assert.equal(r.live.text, 'Hi'); assert.equal(r.thought.trim(), 'Hm'); });
  assert.deepEqual([read('Hm\n</think>\n\nHi', 3).content, read('Hm\n</think>\n\nHi', 3).thought], ['Hi', 'Hm']);
});
test('an ordinary answer is not touched', () => {
  for (const t of ['Hi', 'to be or not', 'to=5 is set', 'assistants are nice', 'a <b> c <|x', '  \n- one\n- two', 'Use `<think>` and <|message|> in the format.', '<div>x</div>', 'assistant', '<', '{"todo": []}']) all(t, (r, n) => { assert.equal(r.content, t, `${n}`); assert.equal(r.live.text, t); assert.equal(r.thought, ''); });
  const m = { role: 'assistant', content: 'x' }; assert.equal(tidy(m), m); assert.equal(tidy({ content: MUSE, tool_calls: [{ id: 'a' }] }).tool_calls[0].id, 'a'); assert.ok(labelled(MUSE) && labelled('a</think>') && !labelled('a <b>'));
});
