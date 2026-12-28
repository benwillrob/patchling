import { execSync, spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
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

test('a long function sent back whole replaces that function, not the few lines asked for', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'whole-')), body = Array.from({ length: 70 }, (_, i) => `  step${i}(a);${i % 9 ? '' : '\n'}`).join('\n');
  const long = `// Runs all steps.\nfunction long(a) {\n${body}\n  return a;\n}`, file = `const x = 1;\n\n${long}\n\nfunction next() {\n  return 2;\n}\n`;
  fs.writeFileSync(path.join(repo, 'a.js'), file);
  const p = pieceAt(repo, 'a.js', 4); assert.equal(p.name, ''); assert.equal(p.whole.name, 'long'); assert.ok(p.end - p.start < 15);
  const answer = (code) => 'CHANGE: Step 5 runs twice.\n```\n' + code + '\n```', fixed = long.replace('  step5(a);', '  step5(a);\n  step5(a);');
  const a = parseRewrite(answer(fixed), p); assert.equal(a.error, undefined); apply(repo, a.piece, a.code);
  assert.equal(fs.readFileSync(path.join(repo, 'a.js'), 'utf8'), file.replace('  step5(a);', '  step5(a);\n  step5(a);'));
  // Only the lines asked for still goes where those lines are, and far too much new code is still refused.
  assert.equal(parseRewrite(answer(p.code.replace('step1(a)', 'step1(a, 2)')), p).piece, undefined);
  assert.match(parseRewrite(answer(fixed.replace('  return a;', '  more(a);\n'.repeat(60) + '  return a;')), p).error, /too much new code/);
  // One that stops halfway is not taken for the whole function.
  assert.ok(parseRewrite(answer(fixed.slice(0, 700)), p).error); fs.rmSync(repo, { recursive: true });
});
test('words that a page shows are not taken for made-up names', () => {
  const page = 'p b li button title item n count onClick go className';
  for (const ok of ['<p>user-added (local)</p>', '<p>Pick the item(s) you added. Then go on.</p>', "<p>Don't use removed(old) ones, it's gone.</p>", '<b>{count}</b> <p>{n} added(s)</p>', '<button onClick={() => go(n)} className="a">\n  Add (e.g. one)\n</button>', '<p>See https://x.org/added(1)</p>', "{/* user-added (local) */}"]) assert.deepEqual(madeUp('a.tsx', ok, page), [], ok);
  for (const bad of ['<p>{invented(n)}</p>', '<button onClick={() => invented(n)}>Go (now)</button>', '<li>added (x)</li>\n{invented.map((i) => i.a)}', "if (n > invented(count)) { go('a'); }", "const a = 'x', b = invented(n);", 'const [a] = useState<string>(n);\ninvented(a)']) assert.deepEqual(madeUp('a.tsx', bad, page + ' useState string map'), ['invented'], bad);
  assert.deepEqual(madeUp('a.ts', 'const a = <string>invented(n);', page), ['invented']);
});
test('loose ends a model leaves out are put back', () => {
  const old = ['      </h3>', '      <button onClick={add}>', '        + Add', '      </button>', '    </div>', '    <div className="list">', '      {items.map((x) => (', "        <b key={x.id}>{x.source === 'user' && 'mine'}</b>", '      ))}', '      <i>1</i>', '      <i>2</i>', '      <i>3</i>'], piece = { file: 'a.tsx', name: '', start: 1, end: 12, code: old.join('\n') };
  const say = (lines) => parseRewrite(`PROBLEM: a\nCHANGE: b\n\`\`\`tsx\n${lines.join('\n')}\n\`\`\``, piece), good = old.map((l) => l.replace("'user'", "'local'"));
  assert.equal(say(good).code, good.join('\n')); assert.equal(say(good.slice(5)).code, good.join('\n')); // the start left out
  assert.equal(say(good.slice(5).map((l) => `  ${l}`)).code, good.join('\n')); // and moved sideways
  assert.match(say(good.filter((l) => !/<b/.test(l) && !/\)\)/.test(l))).error, /brackets no longer match/);
  // An answer that ends in a bracket says nothing about what came after it, so nothing is added.
  const tail = { file: 'a.js', name: '', start: 1, end: 5, code: 'const a = 1;\nif (a) {\n  go(a);\n}\nreturn a - 1;' }, ends = 'const a = 1;\nif (a) {\n  go(a);\n  return a + 1;\n}';
  assert.equal(parseRewrite(`\`\`\`js\n${ends}\n\`\`\``, tail).code, ends);
  const doc = '/**\n * Adds.\n */\nfunction add(a) {\n  return a - 1;\n}'; assert.equal(parseRewrite('```js\nfunction add(a) {\n  return a + 1;\n}\n```', { file: 'a.js', name: 'add', start: 1, end: 6, code: doc }).code, doc.replace('-', '+'));
});
test('code is parsed with whatever parser the project has', () => {
  const repo = path.join(WORK, 'parsers'), has = (n, text) => { const d = path.join(repo, 'node_modules', n); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'package.json'), `{"name":"${n}","main":"i.js"}`); fs.writeFileSync(path.join(d, 'i.js'), text); };
  fs.mkdirSync(repo, { recursive: true }); fs.writeFileSync(path.join(repo, 'a.tsx'), 'good'); fs.writeFileSync(path.join(repo, 'b.tsx'), 'bad');
  const ok = (f) => { try { execSync(syntaxCheck(f), { cwd: repo, stdio: 'pipe' }); return true; } catch (e) { return String(e.stderr).trim(); } };
  assert.equal(ok('b.tsx'), true); // nothing to parse it with
  has('typescript', 'module.exports = {};'); has('@babel/parser', "exports.parse = (t) => { if (t === 'bad') throw new Error('Unexpected token (1:1)'); };"); assert.equal(ok('a.tsx'), true); assert.equal(ok('b.tsx'), 'Unexpected token (1:1)');
  has('esbuild', "exports.transformSync = (t) => { if (t === 'bad') throw Object.assign(new Error('x'), { errors: [{ text: 'No closing tag', location: { line: 3 } }] }); };"); assert.equal(ok('a.tsx'), true); assert.equal(ok('b.tsx'), 'No closing tag at line 3');
  fs.rmSync(repo, { recursive: true });
});
