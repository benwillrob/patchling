import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createPlanner, compact, sizeOf } from '../src/memory.js';
import { WORK } from '../src/config.js';
import { callTool } from '../src/tools.js';

const planner = (o) => createPlanner({ weightsGB: 4.7, capGB: 8, maxTokens: 12000, ...o });
test('the budget follows the limit, the Mac and what was measured', () => {
  assert.equal(planner().budget(), 12000);
  const tight = planner({ capGB: 7 }).budget(); assert.ok(tight > 5000 && tight < 9000, tight);
  // Loaded at 5.6 GB with only 2.5 GB free on the Mac: must not grow to the limit.
  assert.ok(planner({ usedGB: () => 5.6, freeGB: () => 2.5 }).budget() <= 4000);
  assert.equal(planner({ freeGB: () => 10 }).budget(), 12000);
  const p = planner(); p.observe(7.8, 8000); assert.ok(p.budget() < 9000);
  const q = planner(); q.ranOut(); assert.ok(q.budget() < 12000);
});
test('never plans past the limit by its own measurements', () => {
  for (const capGB of [7, 8, 10, 12]) for (const rate of [0.0001, 0.0002, 0.0003]) {
    const p = planner({ capGB, maxTokens: 50000 }); p.observe(5.6 + rate * 6000, 6000); const b = p.budget();
    assert.ok(b === 3000 || 5.6 + rate * b <= capGB, `${capGB} ${rate} ${b}`);
  }
});
const talk = () => {
  const m = [{ role: 'system', content: 's' }, { role: 'user', content: 'the issue' }];
  for (let i = 0; i < 8; i++) m.push({ role: 'assistant', content: 'note ' + i, reasoning_content: 'r'.repeat(900), tool_calls: [{ id: 'c' + i, function: { name: 'edit_file', arguments: JSON.stringify({ path: 'f' + i, new_text: 'x'.repeat(900) }) } }] }, { role: 'tool', tool_call_id: 'c' + i, content: 'y'.repeat(9000) });
  return m;
};
test('compacting reaches the target and keeps the conversation valid', () => {
  for (const target of [12000, 6000, 3000]) {
    const m = talk(), n = m.length; compact(m, target);
    assert.ok(sizeOf(m) <= target, `${sizeOf(m)} > ${target}`); assert.equal(m.length, n); assert.equal(m[1].content, 'the issue');
    for (const x of m) for (const c of x.tool_calls || []) JSON.parse(c.function.arguments);
    assert.equal(m.at(-4).content.startsWith('note'), true); assert.ok(m.at(-1).content.startsWith('yyy'));
  }
});
test('a long file is cut at a line, and says where to continue', async () => {
  const d = path.join(WORK, 'long'); fs.mkdirSync(d + '/repo', { recursive: true });
  fs.writeFileSync(d + '/repo/a.js', Array.from({ length: 150 }, (_, i) => `line ${i + 1} ${'z'.repeat(60)}`).join('\n'));
  const out = await callTool(d, 'read_file', { path: 'a.js' }, undefined, 2000);
  assert.ok(out.length < 2200); const next = +out.match(/start_line (\d+)/)[1];
  assert.match(await callTool(d, 'read_file', { path: 'a.js', start_line: next }, undefined, 2000), new RegExp(`^${next}\\tline ${next} `));
  assert.doesNotMatch(await callTool(d, 'read_file', { path: 'a.js' }, undefined, 20000), /continue with/);
  fs.rmSync(d, { recursive: true });
});
