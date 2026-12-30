import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from '../src/config.js';
import { detect, fits, pipSaid, pythons } from '../src/jobs.js';
import { parseIdea, parsePicks, parseVerdict, parseCheck, disowned, pointedAt } from '../src/agent.js';

test('finds the tests of a plain Python project', () => {
  const d = path.join(WORK, 'py'), put = (f, s = '') => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), s); };
  put('app.py'); assert.equal(detect(d).test, '');
  put('tests/test_app.py'); assert.equal(detect(d, { python: [] }).test, 'python3 -m unittest discover -s tests');
  put('tests/__init__.py'); assert.equal(detect(d, { python: [] }).test, 'python3 -m unittest discover -s tests -t .');
  put('requirements.txt'); assert.match(detect(d).test, /pytest/); fs.rmSync(d, { recursive: true });
});
test('reads messy answers from the interpret and locate stages', () => {
  assert.equal(parseIdea('**SCOPE:** NO - It asks for Swift support.\nLIKELY: x').inScope, false); assert.equal(parseIdea('SCOPE: NO - It asks for Swift support.').scope, 'It asks for Swift support.');
  assert.equal(parseIdea('SCOPE: YES, it crashes.\nLIKELY: x').inScope, true); assert.equal(parseIdea('LIKELY: x').inScope, true);
  const i = parseIdea('**LIKELY:** splice gets -1.\nWORDS: `splice`, findIndex; "remove"'); assert.match(i.likely, /splice gets -1/); assert.deepEqual(i.terms.map((w) => w.replace(/\W/g, '')), ['splice', 'findIndex', 'remove']);
  assert.deepEqual(parsePicks('4, 1, 4 and 99, 2, 3', 5), [3, 0, 1]); assert.deepEqual(parsePicks('none of them', 5), []);
});

test('the final check is read strictly', () => {
  assert.equal(parseVerdict('YES, the change improves the pattern, but it does not address the core issue of parsing logs'), 'NO');
  assert.equal(parseVerdict('ASKED: Swift support.\nDOES: It edits a pattern.\n**VERDICT:** NO'), 'NO'); assert.equal(parseVerdict('ASKED: a\nDOES: Removes only a matching item.\nVERDICT: YES'), 'YES');
  assert.equal(parseVerdict('YES, the order is checked first.'), 'YES'); assert.equal(parseVerdict('ASKED: yes this\nDOES: cut off'), 'UNSURE'); assert.equal(parseVerdict(''), 'UNSURE');
  assert.equal(parseVerdict('ASKED: it does not add tax\nDOES: It adds tax.\nVERDICT: YES'), 'YES');
});

test('a pick is checked before any code is changed', () => {
  const code = 'function a() {\n  if (left < 0) return false;\n}';
  assert.deepEqual(['ok', 'sure', 'offset'].map((k) => parseCheck('It guards stock.\nYES `if (left < 0) return false;`', code)[k]), [true, true, 1]);
  assert.equal(parseCheck('It guards stock.\n**NO**, it only checks links.', code).ok, false); assert.equal(parseCheck('', code).ok, false); assert.equal(parseCheck('It is unrelated.\nYES', code).ok, false);
  assert.ok(disowned('This piece is unrelated to the parser, so it cannot be the cause of a bug')); for (const t of ['The timer never stops', 'It does not check the count', 'Related items are lost']) assert.ok(!disowned(t), t);
});

test('a NO without a reason leaves the fix to a person', () => {
  assert.equal(parseVerdict('VERDICT: NO'), 'UNSURE'); assert.equal(parseVerdict('NO'), 'UNSURE');
  assert.equal(parseVerdict('ASKED: Show dates in local time.\nVERDICT: NO'), 'UNSURE'); assert.equal(parseVerdict('NO, it only renames a variable.'), 'NO');
});

const project = (name, files) => { const d = path.join(WORK, name); for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), typeof t === 'string' ? t : JSON.stringify(t)); } return d; };
test('a project without tests is checked by building it', () => {
  const all = { has: () => true }, none = { has: (t) => t === 'npm' }, p = (scripts, more = {}) => ({ 'package.json': { scripts, dependencies: { a: '1' } }, ...more });
  const built = detect(project('b1', p({ build: 'vite build', typecheck: 'tsc' })), all); assert.equal(built.test, 'npm run --silent typecheck'); assert.equal(built.check, 'build');
  assert.equal(detect(project('b2', p({ build: 'vite build', test: 'vitest run' })), all).check, 'test'); assert.equal(detect(project('b3', p({})), all).test, '');
  const lock = project('b4', p({ build: 'x' }, { 'pnpm-lock.yaml': '' })); assert.equal(detect(lock, none).needs, 'pnpm'); assert.equal(detect(lock, all).needs, ''); assert.match(detect(lock, all).setups[0], /^pnpm install/);
  const two = detect(project('b5', p({ build: 'x' }, { 'pnpm-lock.yaml': '', 'package-lock.json': '{}' })), none); assert.equal(two.needs, ''); assert.match(two.setups[0], /^npm ci/);
});
test('Python projects get the newest Python that fits, then older ones', () => {
  const python = [15, 14, 13, 10].map((minor) => ({ minor, file: `/x/python3.${minor}` })), toml = '[build-system]\nrequires = []\n[project]\nrequires-python = ">=3.11,<3.15"\n[project.optional-dependencies]\ntest = ["pytest"]\n';
  const d = detect(project('p1', { 'pyproject.toml': toml }), { python }); assert.deepEqual(d.setups.map((x) => x.split(' ')[0]), ['/x/python3.14', '/x/python3.13']); assert.match(d.setups[0], /-e '\.\[test\]'/);
  assert.match(detect(project('p2', { 'pyproject.toml': toml.replace('<3.15', '<3.12') }), { python }).needs, /^Python >=3\.11/);
  assert.ok(fits('>=3.8', 15)); assert.ok(!fits('<3.14', 14)); assert.ok(fits('==3.13.*', 13)); assert.ok(fits('', 15)); assert.ok(fits('>=3', 15)); assert.ok(!fits('~=3.10.0', 11)); assert.ok(Array.isArray(pythons()));
});

test('a Python that is too new for a package is understood', () => {
  const out = 'ERROR: Ignored the following versions that require a different python version: 0.52.0 Requires-Python >=3.6,<3.9; 1.26.0 Requires-Python >=3.9,<3.13; 2.3.1 Requires-Python >=3.9,<3.14; 9.0 Requires-Python >=3.15\nERROR: Could not find a version that satisfies the requirement nv_one>=2.3.1 (from nemo-toolkit[asr]) (from versions: none)\nERROR: No matching distribution found for nv_one>=2.3.1 (from nemo-toolkit[asr])\n';
  const a = pipSaid(out, 14); assert.equal(a.newest, 13); assert.equal(a.why, 'nv_one, which it needs, has no version for Python 3.14.'); assert.equal(pipSaid(out, 13).newest, 12);
  assert.deepEqual(pipSaid('ERROR: No matching distribution found for tensorrt', 13), { newest: null, why: 'tensorrt, which it needs, has no version for this Mac.' }); assert.equal(pipSaid('x\nerror: subprocess-exited-with-error\n', 13).why, 'subprocess-exited-with-error');
  const python = [15, 14, 12, 10].map((minor) => ({ minor, file: `/x/python3.${minor}` })), d = detect(project('p9', { 'requirements.txt': 'nemo' }), { python }); assert.deepEqual(d.minors, [15, 14, 12]); assert.equal(d.older(13).minor, 12); assert.match(d.older(11).setup, /^\/x\/python3\.10 /); assert.equal(d.older(9), undefined);
});
test('answers seen from small models are read for what they say', () => {
  assert.equal(parseVerdict('The diff modifies the buffer size but does not address hover behavior. The change is unrelated to the reported issue. NO'), 'NO');
  assert.equal(parseVerdict('ASKED: a\nDOES: It does not address much.\nVERDICT: UNSURE'), 'UNSURE');
  assert.equal(parseIdea('LIKELY: We need to produce exactly three lines. The task: "You are the first step of a tool').likely, '');
  assert.match(detect(project('b6', { 'package.json': { workspaces: ['packages/*'], scripts: { test: 'node --test' } } })).setups[0], /^npm install/);
});

test('setup has a second way when the first does not work here', () => {
  const d = detect(project('b7', { 'package.json': { dependencies: { next: '1' }, scripts: { build: 'next build' } }, 'package-lock.json': '{}', 'tsconfig.json': '{}' }), { has: () => true });
  assert.equal(d.setups[1], 'npm ci --no-audit --no-fund --ignore-scripts'); assert.deepEqual(d.others, ['node_modules/.bin/tsc --noEmit']);
  const py = detect(project('p3', { 'pyproject.toml': '[project]\nname = "x"\n[project.optional-dependencies]\noffice = ["openpyxl>=3", "python-docx"]\nall = [\n  "openpyxl>=3",\n  "torch",\n  "python-docx",\n]\n[tool.x]\n' }), { python: [] });
  assert.match(py.extras("E ModuleNotFoundError: No module named 'openpyxl'"), /-e '\.\[office\]'$/); assert.equal(py.extras('1 failed'), ''); assert.equal(py.extras("No module named 'zzz'"), '');
});

test('files pointed out in the issue are recognised however they are written', () => {
  const files = ['src/ui/App.tsx', 'src/theme.js', 'web/index.js', 'api/index.js', 'lib/index.js', 'README.md'];
  for (const t of ['See `src/ui/App.tsx:42`.', 'In App.tsx the link is wrong', 'ui/App.tsx', 'https://github.com/o/r/blob/e566659/src/ui/App.tsx#L20', '[App](./src/ui/App.tsx)', 'at render (src\\ui\\App.tsx:3:1)']) assert.deepEqual(pointedAt(t, files), ['src/ui/App.tsx'], t);
  assert.deepEqual(pointedAt('index.js is broken, e.g. in Node.js 2.0', files), []); assert.deepEqual(pointedAt('api/index.js and theme.js', files), ['api/index.js', 'src/theme.js']);
});
