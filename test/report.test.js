import test from 'node:test';
import assert from 'node:assert/strict';
import { blockReason, RULES, prBody, holdReason, refusesAI, quiet, countChanges } from '../src/report.js';
const diff = 'diff --git a/src/a.js b/src/a.js\nindex 1..2 100644\n--- a/src/a.js\n+++ b/src/a.js\n@@ -1,2 +1,3 @@\n one\n-two\n+2\n+3\ndiff --git a/new.js b/new.js\nnew file mode 100644\n--- /dev/null\n+++ b/new.js\n@@ -0,0 +1 @@\n+hi\n';
const job = { number: 4, problem: 'It broke.', changes: 'It was mended.', tests: 'passed', confirmed: 'test', testCommand: 'npm test', diff, files: ['src/a.js', 'new.js'] };

test('the pull request explains the problem, the change and the check', () => {
  const b = prBody(job);
  assert.ok(b.startsWith('Fixes #4\n')); const order = ['## What was wrong', 'It broke.', '## What changed', 'It was mended.', '`src/a.js` (+2 −1)', '`new.js` (new, +1 −0)', '## How it was checked', '`npm test`'];
  order.reduce((at, s) => { const i = b.indexOf(s, at); assert.ok(i >= 0, s); return i; }, 0);
  assert.match(prBody({ ...job, tests: 'failed' }), /fails on this change/); assert.match(prBody({ ...job, tests: 'none' }), /No tests were run/);
  assert.equal(countChanges('').length, 0);
});
test('model text cannot ping people or close other issues', () => {
  assert.doesNotMatch(quiet('thanks @octocat, fixes #12 and closes o/r#3'), /@octocat|fixes #12|closes o\/r#3/);
  assert.equal(quiet('Fixes the parser'), 'Fixes the parser');
});
test('automatic pull requests hold anything risky', () => {
  assert.equal(holdReason(job), '');
  for (const bad of [{ tests: 'failed' }, { tests: 'none' }, { tests: 'not run' }, { warning: 'x' }, { foreign: true }, { foreign: true, random: true, noAI: true }, { confirmed: 'doubt' }, { confirmed: 'against' }, { confirmed: '' }, { files: ['.github/workflows/a.yml'] }, { diff: 'x'.repeat(300000) }]) assert.notEqual(holdReason({ ...job, ...bad }), '');
  assert.equal(holdReason({ ...job, foreign: true, random: true }), '');
});
test('spots projects that refuse AI-written changes', () => {
  for (const t of ['We do not accept AI-generated pull requests.', 'LLM output is prohibited.', 'Pull requests written by AI will be closed.', '- No AI contributions', 'Please don\'t submit code from ChatGPT.', 'Generative AI is not allowed here.']) assert.ok(refusesAI(t), t);
  for (const t of ['Run the tests. Do not open duplicate issues.', 'An AI chess coach.', 'If you used AI, say so in the description.', 'This tool uses an LLM. There is no setup.', '']) assert.ok(!refusesAI(t), t);
});

test('broken or unwelcome changes are never posted on someone else\'s project', () => {
  const ok = { foreign: true, tests: 'passed', confirmed: 'review' };
  assert.equal(blockReason(ok), ''); assert.equal(blockReason({ tests: 'failed', noAI: true }), '');
  for (const bad of [{ noAI: true }, { tests: 'failed' }, { confirmed: 'doubt' }]) assert.ok(blockReason({ ...ok, ...bad }));
  assert.match(holdReason({ ...ok, random: true }), /no new test proves/); assert.ok(RULES.test('AI_POLICY.md')); assert.ok(!RULES.test('index.js'));
  assert.ok(refusesAI('*Contributions from autonomous AI agents are not accepted.*')); assert.ok(!refusesAI('No backend, account, AI key or runtime dependencies.'));
});

test('a build is never called a test', () => {
  const j = { check: 'build', tests: 'passed', confirmed: 'review', number: 1, testCommand: 'npm run --silent build', diff: '', files: [] };
  assert.match(holdReason(j), /only the build/); assert.match(prBody(j), /no tests\. It still builds/); assert.equal(holdReason({ ...j, tests: 'failed' }), 'it does not build');
  assert.match(prBody({ ...j, check: 'test', testCommand: '/opt/x/python3.15 -m unittest' }), /`python3\.15 -m unittest`/);
});
