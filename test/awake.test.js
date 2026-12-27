import test from 'node:test';
import assert from 'node:assert/strict';
import { createClock } from '../src/awake.js';

test('sleep does not count towards a timeout', () => {
  let t = 0, fired = 0; const c = createClock(() => t);
  c.after(10_000, () => fired++);
  for (let i = 0; i < 5; i++) { t += 500; c.tick(); }
  t += 3_600_000; c.tick(); // an hour with the lid closed
  assert.equal(fired, 0); assert.ok(c.elapsed() <= 5500);
  for (let i = 0; i < 12; i++) { t += 500; c.tick(); }
  assert.equal(fired, 1);
});
test('a cancelled timeout never fires', () => {
  let t = 0, fired = 0; const c = createClock(() => t);
  c.after(1000, () => fired++)(); t += 2000; c.tick(); assert.equal(fired, 0);
});
