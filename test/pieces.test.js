import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseChoice, namedIn, settle } from '../src/agent.js';
import { WORK } from '../src/config.js';
import { pieces, show, choices } from '../src/pieces.js';

const spans = (t) => pieces(t).map((p) => `${p.name}:${p.start}-${p.end}`);
test('cuts code into functions in several languages', () => {
  assert.deepEqual(spans('// adds\nexport function add(\n  a,\n  b,\n) {\n  if (a) {\n    b++;\n  } else {\n    a++;\n  }\n  return a + b;\n}\nconst twice = (x) => x * 2;\nif (x) {\n  y();\n}\n'), ['add:1-12', 'twice:13-13']);
  assert.deepEqual(spans('class A:\n    def a(self,\n          b):\n        return 1\n\n    @x\n    def b(self) -> int:\n        return 2\n\ndef c():\n    pass\n'), ['A:1-7', 'a:2-4', 'b:6-8', 'c:10-11'].map((s) => s.replace('A:1-7', 'A:1-8')));
  assert.deepEqual(spans('struct V: View {\n    func go(_ a: Int) -> Int {\n        a\n    }\n}\n'), ['V:1-5', 'go:2-4']);
  assert.deepEqual(spans('func (s *S) Run(ctx C) error {\n\treturn nil\n}\n'), ['Run:1-3']);
  assert.deepEqual(spans('public int size()\n{\n    return 1;\n}\n'), ['size:1-4']);
});
test('shows a function with what it calls and who calls it', () => {
  const repo = path.join(WORK, 'pieces'); fs.mkdirSync(repo, { recursive: true });
  const put = (f, s) => (fs.writeFileSync(path.join(repo, f), s), f);
  const files = [put('a.js', 'function tax(n) {\n  return n * 2;\n}\n\nfunction unused() {\n  return 0;\n}\n\nexport function total(n) {\n  return n + tax(n);\n}\n\nsetInterval(() => total(1), 5);\n'), put('b.js', "import { total } from './a.js';\nconsole.log(total(4));\n"), put('c.css', '.a { color: red; }\n')];
  const s = show(repo, files, { path: 'a.js', line: 10 });
  assert.match(s, /== a\.js:9-11 total \(complete\)/); assert.match(s, /== a\.js:1-3 tax, used above/); assert.match(s, /b\.js:2: console/); assert.doesNotMatch(s, /return 0/);
  assert.match(show(repo, files, { name: 'tax' }), /== a\.js:1-3 tax \(complete\)/);
  assert.match(show(repo, files, { path: 'a.js', line: 13 }), /outside any function[\s\S]*13\tsetInterval/);
  assert.match(show(repo, files, { path: 'c.css', line: 1 }), /1\t\.a/);
  assert.throws(() => show(repo, files, { name: 'nope' }), /No function called nope/);
  fs.rmSync(repo, { recursive: true });
});
test('builds and reads a multiple choice question', () => {
  const repo = path.join(WORK, 'choices'); fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'a.js'), 'function one() {\n  return 1;\n}\nfunction two() {\n  return 2;\n}\n');
  const spots = [{ file: 'a.js', line: 2, note: 'timer' }, { file: 'a.js', line: 3 }, { file: 'a.js', line: 5 }], list = choices(repo, spots);
  assert.deepEqual(list.map((c) => c.name), ['one', 'two']); assert.match(list[0].text, /^1\. a\.js:2 in one \(timer\)\nfunction one/);
  assert.deepEqual(choices(repo, spots, { skip: (k) => k === 'a.js:1' }).map((c) => c.name), ['two']);
  fs.rmSync(repo, { recursive: true });
  assert.deepEqual(parseChoice('2 - the timer never stops', 3), { index: 1, reason: 'the timer never stops' });
  assert.deepEqual(parseChoice('**3.** It leaks', 3), { index: 2, reason: 'It leaks' });
  for (const t of ['NONE', '9 - no such piece', '', 'I am not sure about 2']) assert.equal(parseChoice(t, 3), null);
});

test('a choice given in words is still understood', () => {
  const list = [{ file: 'src/go.js', line: 66, name: 'failedTest' }, { file: 'src/engine.js', line: 160, name: 'reportedFile' }, { file: 'src/engine.js', line: 447, name: 'junit' }, { file: 'src/io.js', line: 28, name: '' }];
  assert.equal(namedIn('The most relevant is in `src/engine.js` in the `reportedFile` function, not failedTest', list), 1);
  assert.equal(namedIn('src/io.js:28 in checkDirectory', list), 3); assert.equal(namedIn('Something in src/go.js', list), 0);
  assert.equal(namedIn('Somewhere in src/engine.js', list), -1); assert.equal(namedIn('NONE', list), -1);
});

test('the reason decides when the number does not match it', () => {
  const list = [{ name: 'decodeCatalog' }, { name: 'Debrief' }, { name: 'audit' }, { name: '' }];
  assert.equal(settle({ index: 2, reason: 'The Debrief link points to Detective' }, list).index, 1);
  assert.equal(settle({ index: 2, reason: 'audit is called by Debrief' }, list).index, 2); assert.equal(settle({ index: 3, reason: 'It never stops' }, list).index, 3); assert.equal(settle(null, list), null);
  // Naming a function that the chosen code calls is no reason to go to that function.
  const calls = [{ name: 'renderCard', text: "1. a.js:5 in renderCard\n  recommendedCount('exam', n)" }, { name: 'recommendedCount', text: '2. b.js:9 in recommendedCount' }];
  assert.equal(settle({ index: 0, reason: "It always uses `recommendedCount('exam', n)`" }, calls).index, 0);
  assert.equal(settle({ index: 0, reason: 'recommendedCount gives 65' }, [{ name: 'other', text: '1. a.js:5 in other\n  x()' }, calls[1]]).index, 1);
});
