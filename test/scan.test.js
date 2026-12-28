import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from '../src/config.js';
import { scan } from '../src/scan.js';
import { namesCause, looks } from '../src/worker.js';

test('lists known causes that match the kind of problem', () => {
  const repo = path.join(WORK, 'scan'); fs.mkdirSync(repo, { recursive: true });
  const files = Object.entries({ 'a.js': 'const t = setInterval(tick, 50);\nclearInterval(t);\n', 'b.js': '// setInterval(old)\nsetInterval(poll, 300);\n', 'n.py': 'def add(self, title, tags=[]):\n    pass\n', 'b.test.js': 'setInterval(x, 1)\n' }).map(([f, s]) => (fs.writeFileSync(path.join(repo, f), s), f));
  const hot = scan(repo, files, 'My laptop gets hot'); assert.deepEqual(hot.map((x) => `${x.file}:${x.line}`), ['b.js:2', 'a.js:1']); assert.match(hot[0].note, /never stopped/);
  assert.equal(scan(repo, files, 'Tags get longer and longer')[0].file, 'n.py'); assert.deepEqual(scan(repo, files, 'Typo on the welcome page'), []);
  fs.rmSync(repo, { recursive: true });
});
test('knows when a cause has been named', () => {
  for (const t of ['The bug is in overlay.js. Line 911 runs forever.', 'The bug is clear. Line 10 uses a mutable default.', 'Root cause: the timer is never cleared', 'The cause is the 300ms loop.']) assert.ok(namesCause(t), t);
  for (const t of ['The stage loop stops when nothing moves, so this is not the cause.', 'Let me look at the rest.', 'The problem might be in the timer.', 'The bug is not here.', "This file doesn't contain the bug. Let me look at other files.", undefined]) assert.ok(!namesCause(t), t);
});
test('tells looking around from testing', () => {
  assert.ok(looks('search', {})); assert.ok(looks('run', { command: 'git log --oneline' }, 'npm test')); assert.ok(looks('run', { command: 'ls' }, ''));
  assert.ok(!looks('run', { command: 'npm test --silent' }, 'npm test')); assert.ok(!looks('edit_file', {})); assert.ok(!looks('finish', {}));
});
