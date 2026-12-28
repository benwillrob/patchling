import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { awake, setAwake } from '../src/caffeine.js';
const held = () => execFileSync('/bin/ps', ['-axo', 'command='], { encoding: 'utf8' }).includes(`caffeinate -i -w ${process.pid}`);
const wait = () => new Promise((r) => setTimeout(r, 300));
test('the coffee button really holds and releases the Mac', async () => {
  assert.equal(awake(), false);
  setAwake(true); setAwake(true); await wait(); assert.ok(awake() && held());
  setAwake(false); await wait(); assert.ok(!awake() && !held());
  setAwake(true); setAwake(false); setAwake(true); await wait(); assert.ok(awake() && held()); // a late exit must not switch it off
  setAwake(false);
});
