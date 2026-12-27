import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JOBS } from '../src/config.js';
import * as J from '../src/jobs.js';

test('discarding keeps the record, deleting removes it', () => {
  const a = J.enqueue('o/r', 1, 'one'), b = J.enqueue('o/r', 2, 'two'), file = path.join(JOBS, a.id + '.json');
  assert.equal(J.enqueue('o/r', 1, 'one').id, a.id);
  a.status = 'review'; a.diff = 'the change'; J.discard(a.id);
  const kept = JSON.parse(fs.readFileSync(file)); assert.equal(kept.status, 'discarded'); assert.equal(kept.diff, 'the change');
  assert.notEqual(J.enqueue('o/r', 1, 'one').id, a.id); // can be tried again
  J.clearHistory(); assert.ok(!fs.existsSync(file)); assert.ok(J.jobs.has(b.id)); // open work is untouched
  for (const id of [...J.jobs.keys()]) J.remove(id);
});
test('work in progress cannot be discarded or deleted', () => {
  const a = J.enqueue('o/r', 3, 'x'); a.status = 'running';
  assert.throws(() => J.discard(a.id)); assert.throws(() => J.remove(a.id)); a.status = 'stopped'; J.remove(a.id);
});
