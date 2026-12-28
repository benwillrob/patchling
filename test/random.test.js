import test from 'node:test';
import assert from 'node:assert/strict';
import { notABug, wantsMore, canTest, tooMuch } from '../src/github.js';

test('random picks are bugs whose tests can run here', () => {
  for (const t of ['Test: check that every source has a valid feed URL', '[Feature] dark mode', 'docs: fix typo', 'Add a settings page']) assert.ok(notABug(t), t);
  for (const t of ['PDF export: pictures are stretched', 'Adding two items crashes', 'fix(web): grid loses list', 'Testing mode never ends']) assert.ok(!notABug(t), t);
  for (const t of ['Decode numeric XML entities in parseNodes and add tests', 'README: wrong branch', 'Finish the fixes left from #5']) assert.ok(notABug(t), t);
  assert.ok(wantsMore({ title: 'Crash on save', labels: [{ name: 'bug' }, { name: 'enhancement' }] })); assert.ok(!wantsMore({ title: 'Crash on save', labels: [{ name: 'bug' }], body: '## Steps' }));
  // An issue chosen by hand may ask for something small and new.
  for (const title of ['feat(parser): add Swift diagnostics', 'Add a --quiet option', 'Crash on save', 'fix: tests hang']) assert.equal(tooMuch({ title, body: 'Short.' }), '', title);
  assert.match(tooMuch({ title: 'docs: fix typo' }), /documents/); assert.match(tooMuch({ title: 'Test: check every feed' }), /tests/); assert.match(tooMuch({ title: 'feat: accounts', body: '- [ ] step\n'.repeat(12) }), /too big/); assert.match(tooMuch({ title: 'Rewrite the engine in Rust' }), /rework/);
  const s = (t) => ({ scripts: { test: t } }), none = () => false, all = () => true;
  assert.ok(canTest(s('vitest run'), none)); assert.ok(!canTest(s('bun test'), none)); assert.ok(!canTest(s('tsc && pnpm -r test'), none)); assert.ok(canTest(s('bun test'), all));
  assert.ok(!canTest({ packageManager: 'pnpm@9.1.0', ...s('turbo run test') }, none)); assert.ok(canTest({ packageManager: 'npm@10', ...s('vitest run') }, none));
  assert.ok(!canTest({}, all)); assert.ok(!canTest(s('echo "Error: no test specified" && exit 1'), all));
});
