import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { WORK } from '../src/config.js';
import { canTry, parseRepro, prepare, isolate, readRun, stillThere } from '../src/repro.js';

const block = (s) => '```js\n' + s + '\n```';
test('reads a check and refuses ones that show nothing', () => {
  const file = 'function add(a, b) { return a - b; }\nexport const two = 2;';
  assert.equal(parseRepro(block("import { add } from './a.js';\nexpect(add(1, 2), 3);"), 'a.js', file).body, 'expect(add(1, 2), 3);');
  for (const [bad, why] of [['add(1, 2);', /never calls/], ['expect(sumPrices([1]), 1);', /example/], ['function add(a, b) { return 0; }\nexpect(add(1, 2), 3);', /again/], ['expect(1, 2);', /does not use/]]) assert.match(parseRepro(block(bad), 'a.js', file).error, why);
  assert.equal(parseRepro('CANNOT: it is about colours.', 'a.js', file).cannot, 'it is about colours.'); assert.ok(parseRepro('Sure.', 'a.js', file).error);
  assert.ok(canTry('a.tsx') && canTry('a.py') && !canTry('a.css') && !canTry('a.d.ts'));
});
test('the bug happens with the old code and not with the new', () => {
  const repo = path.join(WORK, 'repro'); const put = (f, t) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); };
  const run = (file, body, issue = '', timeout = 8000) => { const p = prepare(repo, file, body), r = spawnSync('/bin/bash', ['-c', p.command], { cwd: repo, encoding: 'utf8', timeout }); p.clean(); return readRun({ out: r.stdout + r.stderr, timedOut: !!r.error }, issue); };
  put('package.json', '{"type":"module"}'); put('src/tax.js', 'export const rate = 2;\n');
  const js = (op) => `#!/usr/bin/env node\nimport { rate } from './tax.js';\nfunction add(a, b) { return (a ${op} b) * rate; }\nexport class Box { get x() { return add(1, 2); } }\n`; // add is not exported
  put('src/a.js', js('-')); let r = run('src/a.js', 'expect(add(1, 2), 6);'); assert.equal(r.state, 'happens'); assert.match(r.said, /expected 6, got -2/);
  put('src/a.js', js('+')); assert.equal(run('src/a.js', 'expect(new Box().x, 6);').state, 'fine'); assert.equal(run('src/a.js', 'expect(nothing.x, 6);').state, 'broken');
  put('src/b.cjs', "const path = require('node:path');\nfunction base(p) { return p.name.trim(); }\nmodule.exports = { base };\n");
  assert.equal(run('src/b.cjs', 'expect(base({}), "a");').state, 'broken'); assert.equal(run('src/b.cjs', 'expect(base({}), "a");', "It says: Cannot read properties of undefined (reading 'trim')").state, 'happens');
  put('src/c.ts', 'export function half(n: number): number { return n; }\n'); assert.equal(run('src/c.ts', 'expect(half(4), 2);').state, 'happens');
  put('tsconfig.json', '{\n  // short names\n  "compilerOptions": { "paths": { "~/*": ["./src/*"], }, }\n}'); put('src/lib/ids.ts', 'export const id = (n: number) => n + 1;\n'); put('src/lib/more/index.ts', 'export const more = 5;\n'); put('src/look.css', 'a {}');
  put('src/store.ts', "import { id } from './lib/ids';\nimport { more } from '~/lib/more';\nimport { id as same } from '@/lib/ids.js';\nimport './look.css';\ninterface S { n: number }\nconst make = (s: S): number => id(s.n) + more + same(0);\n");
  r = run('src/store.ts', 'expect(make({ n: 1 }), 8);'); assert.equal(r.state, 'fine', r.said); assert.equal(run('src/store.ts', 'expect(make({ n: 1 }), 9);').state, 'happens');
  put('src/d.js', 'export function spin() { while (true) {} }\n'); assert.equal(run('src/d.js', 'spin();\nexpect(1, 1);', 'The app freezes', 1500).state, 'happens'); assert.equal(run('src/d.js', 'spin();\nexpect(1, 1);', 'Wrong colour', 1500).state, 'broken');
  put('pkg/__init__.py', ''); put('pkg/two.py', 'TWO = 2\n'); put('pkg/one.py', 'from .two import TWO\n\ndef twice(n):\n    return n + TWO\n\nif __name__ == "__main__":\n    raise SystemExit(3)\n');
  r = run('pkg/one.py', 'value = twice(5)\nexpect(value, 10)'); assert.equal(r.state, 'happens'); assert.match(r.said, /expected 10, got 7/); assert.equal(run('pkg/one.py', 'expect(twice(2), 4)').state, 'fine'); assert.equal(run('pkg/one.py', 'expect(nope(2), 4)').state, 'broken');
  assert.deepEqual(fs.readdirSync(path.join(repo, 'src')).filter((f) => /patchling/.test(f)), []); fs.rmSync(repo, { recursive: true });
});
test('a try leaves nothing behind for the next one', () => {
  const base = path.join(WORK, "it's a try"), repo = path.join(base, 'repo'), place = path.join(base, 'tmp', 'try'); fs.mkdirSync(path.join(repo, 'node_modules/two'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'node_modules/two/index.js'), 'module.exports = 2;'); fs.symlinkSync('store.py', path.join(repo, 'link.py'));
  const py = (line) => `import json, os\nfrom pathlib import Path\n\nclass Store:\n    def __init__(self, path):\n        self.path = Path(path)\n        self.notes = json.loads(self.path.read_text()) if self.path.exists() else []\n\n    def add(self, tags=None):\n        ${line}\n        self.path.write_text(json.dumps(self.notes))\n`;
  const run = (file, body) => { const room = isolate(repo, place), r = spawnSync('/bin/bash', ['-c', room.inside(prepare(place, file, body).command)], { cwd: repo, encoding: 'utf8' }); room.clean(); return readRun({ out: r.stdout + r.stderr }, ''); };
  for (const where of ["'notes.json'", "os.path.expanduser('~/notes.json')", "os.environ['TMPDIR'] + 'notes.json'"]) {
    const check = `store = Store(${where})\nstore.add()\nexpect(store.notes[0], ['all'])`;
    fs.writeFileSync(path.join(repo, 'store.py'), py("self.notes.append(['all', 'all'])")); assert.equal(run('store.py', check).state, 'happens', where);
    fs.writeFileSync(path.join(repo, 'store.py'), py("self.notes.append(['all'])")); assert.equal(run('store.py', check).state, 'fine', where);
  }
  fs.writeFileSync(path.join(repo, 'a.cjs'), "const two = require('two');\nfunction get() { return two; }\n"); assert.equal(run('a.cjs', 'expect(get(), 2);').state, 'fine');
  assert.deepEqual(fs.readdirSync(repo).sort(), ['a.cjs', 'link.py', 'node_modules', 'store.py']); assert.ok(!fs.existsSync(place) && fs.existsSync(path.join(repo, 'node_modules/two/index.js')));
  fs.rmSync(base, { recursive: true });
});

test('a check only rejects a fix by itself when the result is still the same', () => {
  const run = (...w) => readRun({ out: w.map((x) => `\nPATCHLING BUG ${JSON.stringify(x)}\n`).join('') + '\nPATCHLING FINE \n' }, '');
  const old = run("expected '{number}', got '{number}.{number2}'", "expected '{date}', got '{number}-{number2}'");
  assert.equal(old.state, 'happens'); assert.equal(old.wrong.length, 2);
  assert.equal(stillThere(old.wrong, run("expected '{number}', got '{version}'").wrong), false);
  assert.equal(stillThere(old.wrong, run("expected '{number}', got '{version}'", "expected '{date}', got '{number}-{number2}'").wrong), true);
  assert.equal(stillThere(old.wrong, undefined), true);
  assert.equal(readRun({ out: `\nPATCHLING BUG "expected 1, got 2"\n`, timedOut: true }, '').state, 'happens');
});
