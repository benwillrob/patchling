import test from 'node:test';
import assert from 'node:assert/strict';
import { BUGS, found, startBench, bench } from '../src/bench.js';

test('marks benchmark answers', () => {
  const say = (line, name = 'answer') => ({ tool_calls: [{ function: { name, arguments: JSON.stringify({ line, reason: 'x' }) } }] });
  for (const b of BUGS) { assert.ok(b.line <= b.code.trim().split('\n').length); assert.ok(found(say(b.line), b)); assert.ok(!found(say(99), b)); assert.ok(!found({ content: 'line 3' }, b)); }
  assert.ok(!found(say(3, 'other'), BUGS[0]));
});
test('never runs alongside a fix', () => {
  assert.throws(() => startBench([{ id: 'm' }], { busy: () => true }), /current fix/); assert.throws(() => startBench([], { busy: () => false }), /No installed model/); assert.equal(bench.running, false);
});
