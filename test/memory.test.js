import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createPlanner, contextFor } from '../src/memory.js';
import { WORK } from '../src/config.js';
import { callTool } from '../src/tools.js';

const planner = (o) => createPlanner({ weightsGB: 4.7, capGB: 8, maxTokens: 12000, ...o });
test('the budget follows the limit, the Mac and what was measured', () => {
  assert.equal(planner().budget(), 12000);
  const tight = planner({ capGB: 7 }).budget(); assert.ok(tight > 5500 && tight < 8000, tight);
  // Loaded at 5.8 GB with only 2.5 GB free on the Mac: must not grow to the limit.
  assert.ok(planner({ usedGB: () => 5.8, freeGB: () => 2.5 }).budget() <= 5000);
  assert.equal(planner({ freeGB: () => 10 }).budget(), 12000);
  const p = planner(); p.observe(7.8, 8000); assert.ok(p.budget() < 9000);
  const q = planner(); q.ranOut(); assert.ok(q.budget() < 12000);
  let cap = 8; const live = planner({ capGB: () => cap }), before = live.budget(); cap = 7; assert.ok(live.budget() < before);
});
test('matches memory measured on a real model', () => {
  // Ornith 9B, reading 256 tokens at a time: conversation tokens and peak GB.
  const p = (gb) => planner({ capGB: gb, maxTokens: 50000 }).budget();
  for (const [tokens, peak] of [[1574, 5.85], [5233, 6.42]]) assert.ok(5.69 + tokens * 0.00016 >= peak - 0.15, `${tokens}`);
  assert.ok(p(6.62) >= 4000 && 5.69 + p(8) * 0.00016 <= 8);
});
test('never plans past the limit by its own measurements', () => {
  for (const capGB of [7.5, 8, 10, 12]) for (const over of [1, 1.2, 1.4]) {
    const p = planner({ capGB, maxTokens: 50000 }); p.observe(4.7 + over + 6000 * 0.00016, 6000); const b = p.budget();
    assert.ok(b === 4000 || 4.7 + over + 0.00016 * b <= capGB, `${capGB} ${over} ${b}`);
  }
});
test('a long file is cut at a line, and says where to continue', async () => {
  const d = path.join(WORK, 'long'); fs.mkdirSync(d + '/repo', { recursive: true });
  fs.writeFileSync(d + '/repo/a.js', Array.from({ length: 150 }, (_, i) => `line ${i + 1} ${'z'.repeat(60)}`).join('\n'));
  const out = await callTool(d, 'read_file', { path: 'a.js' }, undefined, 2000);
  assert.ok(out.length < 2200); const next = +out.match(/start_line (\d+)/)[1];
  assert.match(await callTool(d, 'read_file', { path: 'a.js', start_line: next }, undefined, 2000), new RegExp(`^${next}\\tline ${next} `));
  assert.doesNotMatch(await callTool(d, 'read_file', { path: 'a.js', start_line: 40 }, undefined, 20000), /continue with/);
  fs.rmSync(d, { recursive: true });
});
test('a bigger memory limit gives a longer conversation', () => {
  const at = (gb) => contextFor(4.7, gb, 24000);
  assert.ok(at(7) < at(8) && at(8) < at(9) && at(9) < 24000); assert.equal(at(16), 24000); assert.equal(at(5), 4000);
  // A 7.7 GB model with a 14 GB limit gets twice the old fixed 12,000.
  assert.equal(createPlanner({ weightsGB: 7.7, capGB: 14, maxTokens: 24000, overheadGB: 1.4, usedGB: () => 9, freeGB: () => 9 }).budget(), 24000);
});
test('what llama.cpp says a conversation takes leaves more room than the careful guess', () => {
  const p = (more) => planner({ weightsGB: 15.5, capGB: 17.5, maxTokens: 24000, ...more }).budget(); assert.equal(p(), 4000); assert.ok(p({ perToken: 0.00003, overheadGB: 0.9 }) > 12000);
});
