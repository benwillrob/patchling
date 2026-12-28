import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from '../src/config.js';
import { linesAt, mark, parseMany, quotes } from '../src/places.js';
import { pointedAt } from '../src/agent.js';
import { prepare, readRun } from '../src/repro.js';
import { execSync } from 'node:child_process';

const at = (text, files = ['src/a.ts', 'src/b.ts']) => linesAt(text, (s) => pointedAt(s, files)).map((x) => `${path.basename(x.file)}:${x.line}${x.end > x.line ? `-${x.end}` : ''}`).join(' ');
test('reads the lines a report names', () => {
  assert.equal(at('It compares with user (`src/a.ts:9`, `:12`, `:20`). The server is fine (`src/b.ts:3`).'), 'a.ts:9 a.ts:12 a.ts:20 b.ts:3');
  assert.equal(at('- Bank: [`src/a.ts` L67-L70](https://github.com/o/r/blob/9a038f/src/a.ts#L67-L70)\n- Home: [`src/b.ts` L140](https://github.com/o/r/blob/9a038f/src/b.ts#L140) and [L171-L178](https://github.com/o/r/blob/9a038f/src/b.ts#L171-L178)'), 'a.ts:67-70 b.ts:140 b.ts:171-178');
  assert.equal(at('See `a.ts` lines 3 and 9, then 5 users. File "src/b.ts", line 44, in x. src/b.ts:50:7'), 'a.ts:3 a.ts:9 b.ts:44 b.ts:50');
  for (const no of ['a.ts is 300 lines long at 10:30', 'localhost.ts:80', 'a.ts has 5, 6 things', '```\nat run (src/a.ts:9:1)\n```', 'other/a.js:4']) assert.equal(at(no), '', no);
});
test('follows a line while the file changes, until the line itself changes', () => {
  const repo = path.join(WORK, 'marks'), f = path.join(repo, 'a.js'); fs.mkdirSync(repo, { recursive: true });
  const lines = Array.from({ length: 30 }, (_, i) => (i % 10 === 5 ? 'same();' : `line${i};`)); fs.writeFileSync(f, lines.join('\n'));
  const one = mark(repo, { file: 'a.js', line: 16 }), range = mark(repo, { file: 'a.js', line: 20, end: 22 }); assert.equal(one(), 16); assert.equal(range(), 20);
  fs.writeFileSync(f, ['new();', 'new();', ...lines].join('\n')); assert.equal(one(), 18); assert.equal(range(), 22);
  fs.writeFileSync(f, lines.map((l, i) => (i === 15 ? 'other();' : l)).join('\n')); assert.equal(one(), 0); assert.equal(range(), 20);
  assert.equal(mark(repo, { file: 'gone.js', line: 1 })(), 0); fs.rmSync(repo, { recursive: true });
});
test('reads several picks', () => {
  assert.deepEqual(parseMany('3, 5', 6), [2, 4]); assert.deepEqual(parseMany('4 - it has 2 loops', 6), [3]); assert.deepEqual(parseMany('Pieces: 2 and 3', 6), [1, 2]); assert.deepEqual(parseMany('9', 6), []); assert.deepEqual(parseMany('none', 6), []);
});
test('a check that expects a pattern tries it on the text', () => {
  const repo = path.join(WORK, 'patterns'); fs.mkdirSync(repo, { recursive: true });
  const run = (file, text, body) => { fs.writeFileSync(path.join(repo, file), text); const p = prepare(repo, file, body); let out = ''; try { out = execSync(p.command, { cwd: repo, encoding: 'utf8' }); } catch (e) { out = `${e.stdout}${e.stderr}`; } p.clean(); return readRun({ out, code: 0 }, '').state; };
  const js = 'export const tag = (on) => `<b aria-pressed="${on}">`;\n', py = 'import re\ndef tag(on):\n    return "<b on=%s>" % on\n';
  assert.equal(run('a.mjs', js, 'expect(tag(true), /aria-pressed="true"/);'), 'fine'); assert.equal(run('a.mjs', js, 'expect(tag(false), /aria-pressed="true"/);'), 'happens');
  assert.equal(run('a.py', py, 'expect(tag(1), re.compile("on=1"))'), 'fine'); assert.equal(run('a.py', py, 'expect(tag(2), re.compile("on=1"))'), 'happens');
  fs.rmSync(repo, { recursive: true });
});
test('a yes counts when it quotes code that is there, also a part of the line', () => {
  const code = "  ${domains.map((d) => `<button class=\"chip ${on === d ? 'active' : ''}\" data-id=\"${d}\">${d}</button>`)}";
  assert.ok(quotes("It lacks a state.\n\n**YES**\n```html\n<button class=\"chip ${on === d ? 'active' : ''}\" data-id=\"${d}\">${d}</button>\n```", code));
  assert.ok(!quotes("It lacks a state.\nYES\n```js\n<button class=\"bank-chip ${on ? 'active' : ''}\">\n```", code)); assert.ok(!quotes('YES it is wrong', code));
});
