import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from '../src/config.js';
import { syntaxCheck, madeUp, failures, pieceAt, parseRewrite, apply, changeText } from '../src/rewrite.js';

test('takes out a piece, reads the rewrite and puts it back in place', () => {
  const repo = path.join(WORK, 'rewrite'), f = path.join(repo, 'a.js'), text = 'class A {\n  one() {\n    return 1;\n  }\n\n  two() {\n    return 2;\n  }\n}\n\nlet x = 1;\nsetInterval(() => x++, 5);\n\nlet y;\n';
  fs.mkdirSync(repo, { recursive: true }); fs.writeFileSync(f, text);
  const p = pieceAt(repo, 'a.js', 7); assert.equal(p.name, 'two'); assert.equal(p.code, '  two() {\n    return 2;\n  }');
  const a = parseRewrite('PROBLEM: It gave 2.\nCHANGE: It gives 3.\n```js\ntwo() {\n  return 3;\n}\n```', p);
  assert.deepEqual(a, { code: '  two() {\n    return 3;\n  }', problem: 'It gave 2.', change: 'It gives 3.' });
  const undo = apply(repo, p, a.code); assert.equal(fs.readFileSync(f, 'utf8'), text.replace('return 2', 'return 3')); undo(); assert.equal(fs.readFileSync(f, 'utf8'), text);
  assert.equal(pieceAt(repo, 'a.js', 12).code, 'let x = 1;\nsetInterval(() => x++, 5);'); assert.equal(pieceAt(repo, 'gone.js', 1), null);
  for (const [bad, why] of [['no code', /no code block/], ['```\ntwo() {', /stops before its end/], ['```\ntwo() {\n  // ... rest of the code\n}\n```', /left code out/], ['```\ntwo() {\n    return 2;\n  }\n```', /unchanged/]]) assert.match(parseRewrite(bad, p).error, why);
  assert.match(parseRewrite('```\n' + 'x();\n'.repeat(60) + '```', p).error, /too much new code/);
  assert.match(parseRewrite('CHANGE: y\n```js\ntwo() {\n  return 3;\n}', p).code, /return 3/);
  assert.match(parseRewrite('```\nthe whole piece again, every line\n```', p).error, /does not contain two/); assert.match(parseRewrite('```\nfunction sumPrices() {}\n```', p).error, /the example/);
  assert.equal(failures('✔ fine\nok 1 - a\n✖ breaks\n  Error: no\nℹ pass 1'), '✖ breaks\n  Error: no');
  assert.equal(changeText('a.js', 6, p.code, a.code), 'Changed a.js:7\n   two() {\n-    return 2;\n+    return 3;\n   }');
  fs.rmSync(repo, { recursive: true });
});

test('names that exist nowhere are caught', () => {
  const file = 'const enter = (state, { room }) => ({ hp: state.hp + state.regenerate });';
  assert.deepEqual(madeUp('a.js', 'const enter = (state, { room }) => ({ hp: Math.min(prevState.hp + 1, 21) });', file), ['prevState']);
  for (const ok of ['const cap = 21; const enter = (state) => { const next = make(state); function make(s) { return s.hp; } return next.hp; };', 'for (const x of [1]) x.y();', 'items.map((it) => it.name).filter(Boolean); // foo.bar()', 'const { a, b } = state; a.x(); b.y();', "say('foo.bar()'); async function say(text) { return text.length; }", 'try { state.x(); } catch (err) { err.message.trim(); }'])
    assert.deepEqual(madeUp('a.js', ok, file + ' items'), [], ok);
  assert.deepEqual(madeUp('a.py', 'foo.bar()', ''), []);
});

test('a piece stays inside its function, and lost code is refused', () => {
  const repo = path.join(WORK, 'inside'); fs.mkdirSync(repo, { recursive: true });
  const body = Array.from({ length: 80 }, (_, i) => `  line${i}();`).join('\n');
  fs.writeFileSync(path.join(repo, 'a.js'), `function big() {\n${body}\n}\nfunction next() {\n  return 1;\n}\n`);
  const p = pieceAt(repo, 'a.js', 79); assert.match(p.code, /line77/); assert.doesNotMatch(p.code, /next/); assert.equal(p.end, 82);
  assert.match(parseRewrite('```\n' + p.code.split('\n').slice(0, 5).join('\n') + '\n```', p).error, /left out \d+ lines/);
  assert.match(syntaxCheck('a.tsx'), /typescript/);
});

test('the TypeScript check reports mistakes and steps aside when the compiler cannot be used', () => {
  const run = (name, body) => { const d = path.join(WORK, name), m = path.join(d, 'node_modules/typescript'); fs.mkdirSync(m, { recursive: true }); fs.writeFileSync(path.join(m, 'index.js'), body); fs.writeFileSync(path.join(d, 'a.tsx'), 'x');
    return spawnSync('/bin/sh', ['-c', syntaxCheck('a.tsx')], { cwd: d, encoding: 'utf8' }); };
  const api = (list) => `exports.flattenDiagnosticMessageText=(t)=>t;exports.transpileModule=()=>({diagnostics:${list}})`;
  assert.equal(run('ts-none', '').status, 0); assert.equal(run('ts-throws', 'throw Error("no")').status, 0); assert.equal(run('ts-good', api('[]')).status, 0);
  const bad = run('ts-bad', api('[{messageText:"Expected a tag",start:0,file:{getLineAndCharacterOfPosition:()=>({line:2})}}]')); assert.equal(bad.status, 1); assert.match(bad.stderr, /Expected a tag at line 3/);
});

test('marks from a diff are taken out of an answer', () => {
  const piece = { file: 'a.js', name: '', code: "const V = [\n  ['path', 1],\n  ['number', 2],\n];" }, say = (c) => parseRewrite(`CHANGE: x\n\`\`\`js\n${c}\n\`\`\``, piece).code;
  const want = "const V = [\n  ['path', 1],\n  ['version', 3],\n  ['number', 4],\n];";
  assert.equal(say("const V = [\n  ['path', 1],\n-  ['number', 2],\n+  ['version', 3],\n+  ['number', 4],\n];"), want);
  assert.equal(say(" const V = [\n   ['path', 1],\n-  ['number', 2],\n+  ['version', 3],\n+  ['number', 4],\n ];"), want);
  const list = { file: 'a.md', name: '', code: '- one\n- two' }; assert.equal(parseRewrite('```\n- one\n- three\n```', list).code, '- one\n- three');
  assert.equal(parseRewrite('```\nkeys:\n- three\n```', { file: 'a.yml', name: '', code: 'keys: []' }).code, 'keys:\n- three');
});
test('a change of only comments or spacing is not a fix', () => {
  const piece = { file: 'a.js', name: 'f', code: '/** Adds one. */\nfunction f(a) {\n  // here\n  return a;\n}' }, say = (c) => parseRewrite(`\`\`\`js\n${c}\n\`\`\``, piece);
  assert.match(say('function f(a) {\n  return a;\n}').error, /Only comments/); assert.match(say('function f(a) {\n  // fixed\n    return a;\n}').error, /Only comments/);
  assert.equal(say('function f(a) {\n  return a + 1;\n}').error, undefined);
});
