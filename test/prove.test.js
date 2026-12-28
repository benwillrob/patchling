import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from '../src/config.js';
import { testFileFor, sample, parseTest, append, lacking, importFor } from '../src/prove.js';

test('finds the right test file and reads a new test', () => {
  const repo = path.join(WORK, 'prove'); fs.mkdirSync(path.join(repo, 'test'), { recursive: true });
  const w = (f, t) => fs.writeFileSync(path.join(repo, f), t);
  w('test/other.test.js', "import { b } from '../src/b.js';\ntest('b', () => {});\n"); w('test/cart.test.js', "import { Cart } from '../src/cart.js';\nconst x = 1;\ntest('adds', () => { assert.ok(1); });\n"); w('test/util.js', '// cart');
  const tests = ['test/other.test.js', 'test/cart.test.js', 'test/util.js'];
  assert.equal(testFileFor(repo, tests, 'src/cart.js', 'remove'), 'test/cart.test.js'); assert.equal(testFileFor(repo, tests, 'src/zzz.js', ''), null); assert.equal(testFileFor(repo, tests, 'src/cart.py', ''), null);
  w('test/zoo.spec.js', "import { test } from '@playwright/test';\nimport '../src/zoo.js';\ntest('zoo', () => {});\n"); assert.equal(testFileFor(repo, ['test/zoo.spec.js'], 'src/zoo.js', ''), null);
  assert.match(sample(fs.readFileSync(path.join(repo, tests[1]), 'utf8')), /import \{ Cart \}[^]*test\('adds'/);
  assert.equal(parseTest("```js\nimport assert from 'x';\ntest('a', () => { assert.ok(1); });\n```", false, "import assert from 'node:assert';"), "test('a', () => { assert.ok(1); });");
  for (const bad of ['words', '```\nconst a = 1;\n```', "```\ntest('a', () => {});\n```", "```\ntest.skip('a', () => { assert.ok(0); });\n```"]) assert.equal(parseTest(bad), '');
  assert.match(parseTest('```python\ndef test_a():\n    assert f() == 1\n```', true), /^def test_a/);
  const undo = append(repo, tests[1], "test('new', () => {});"); assert.match(fs.readFileSync(path.join(repo, tests[1]), 'utf8'), /\}\);\n\ntest\('new'/); undo(); assert.doesNotMatch(fs.readFileSync(path.join(repo, tests[1]), 'utf8'), /'new'/);
  fs.rmSync(repo, { recursive: true });
});
test('keeps the imports a new test needs, without the ones the file has', () => {
  const t = "test('a', () => { expect(render(1)).toBe(2); });", have = "import { expect, test } from 'vitest';\nimport React from 'react';\n";
  assert.equal(parseTest(`\`\`\`tsx\nimport React, { act } from 'react';\nimport {\n  expect,\n  vi,\n} from 'vitest';\nimport { render as draw } from './x';\n\n${t}\n\`\`\``, false, have), `import { act } from 'react';\nimport { vi } from 'vitest';\nimport { render as draw } from './x';\n\n${t}`);
  assert.equal(parseTest(`\`\`\`js\nconst { a, b } = require('./m');\n${t}\n\`\`\``, false, "const { a } = require('./m');"), `const { b } = require('./m');\n\n${t}`);
  const py = 'def test_a():\n    import os\n    assert f(os.sep) == 1';
  assert.equal(parseTest('```python\nimport sys\nimport tkinter as tk\nfrom app.x import f, g\n\n' + py + '\n```', true, 'import sys\nfrom app.x import g\n'), `import tkinter as tk\nfrom app.x import f\n\n${py}`);
});
test('finds the import for a name the test forgot', () => {
  const repo = path.join(WORK, 'forgot'), w = (f, t) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); return f; };
  const files = [w('src/ui/page.tsx', "import { Row } from './row';\nexport function Page() {}\n"), w('src/ui/row.tsx', 'export const Row = 1;\n'), w('src/other.test.tsx', "import { MemoryRouter, Route } from 'react-router';\n"), w('test/a.test.tsx', ''),
    w('lib/app/__init__.py', ''), w('lib/app/ui/__init__.py', ''), w('lib/app/ui/win.py', 'import tkinter as tk\nfrom .base import Base\nclass Window:\n    pass\n'), w('tests/test_a.py', '')];
  const js = (n) => importFor(repo, files, 'test/a.test.tsx', n, 'src/ui/page.tsx'), py = (n) => importFor(repo, files, 'tests/test_a.py', n, 'lib/app/ui/win.py');
  assert.equal(js('MemoryRouter'), "import { MemoryRouter } from 'react-router';"); assert.equal(js('Page'), "import { Page } from '../src/ui/page';"); assert.equal(js('Row'), "import { Row } from '../src/ui/row';"); assert.equal(js('nothing'), '');
  assert.equal(py('tk'), 'import tkinter as tk'); assert.equal(py('types'), 'import types'); assert.equal(py('Window'), 'from app.ui.win import Window'); assert.equal(py('Base'), '');
  assert.equal(lacking("E   NameError: name 'tk' is not defined"), 'tk'); assert.equal(lacking('ReferenceError: act is not defined'), 'act'); assert.equal(lacking('ReferenceError [Error]: save is not defined'), 'save'); assert.equal(lacking('AssertionError: 1'), '');
  fs.rmSync(repo, { recursive: true });
});
