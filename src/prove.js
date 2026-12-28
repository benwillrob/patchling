import fs from 'node:fs';
import path from 'node:path';

// A small model's opinion of its own fix is weak evidence. A test that fails without the fix and passes
// with it is strong evidence, so the model is asked for one, and the app does the checking.
const bare = (f) => path.basename(f).toLowerCase().replace(/([._-](test|spec))?\.[a-z]+$/, '').replace(/^test[_-]/, '');
const family = (f) => (/\.(m|c)?[jt]sx?$/.test(f) ? 'js' : path.extname(f));
export const canAppend = (f) => /\.((m|c)?[jt]sx?|py)$/.test(f); // languages where a test can simply go at the end of a file

// The test file that belongs to a source file: by name first, then one that mentions it.
// A test that ran and got a wrong result speaks against the fix. One that could not run says nothing about it.
const COULD_NOT_RUN = /\b(SyntaxError|IndentationError|TabError|ReferenceError|NameError|ImportError|ModuleNotFoundError|ERR_MODULE_NOT_FOUND|Cannot find (module|name)|is not defined|undefined: |cannot find symbol|PARSE_ERROR|Parse failure|Transform failed|Failed to (parse|resolve|load)|No test suite found)\b/;
export const speaksAgainst = (run) => run.code !== 0 && !run.timedOut && !COULD_NOT_RUN.test(run.out);

export function testFileFor(repo, tests, file, name) {
  const read = (t) => { try { return fs.readFileSync(path.join(repo, t), 'utf8'); } catch { return ''; } };
  // Browser tests need a running site and are not part of the usual test command, so a test there would prove nothing.
  const near = tests.filter((t) => family(t) === family(file) && canAppend(t) && !/@playwright\/test|\bcypress\b|\bcy\.visit\b|puppeteer/.test(read(t).slice(0, 4000)));
  const score = (t) => { const text = read(t); return (/\b(test|it|describe)\s*\(|def test_/.test(text) ? 0 : -99) + (bare(t) === bare(file) ? 4 : 0) + (new RegExp(`[/'". ]${bare(file).replace(/[^\w]/g, '\\$&')}(\\.\\w+)?['"\\s]`, 'i').test(text) ? 2 : 0) + (name && text.includes(name) ? 2 : 0) - text.length / 1e6; };
  return near.slice(0, 200).map((t) => ({ t, n: score(t) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n)[0]?.t || null;
}
// What the model needs to write one more: the imports and helpers at the top, and one existing test.
export function sample(text, max = 3500) {
  const lines = text.split('\n'), first = lines.findIndex((l) => /^\s*(test|it|describe)\s*\(|^\s*(async )?def test_/.test(l)), head = lines.slice(0, Math.max(0, first)).join('\n').slice(0, max / 2);
  return `${head}\n${lines.slice(Math.max(0, first), first + 30).join('\n').slice(0, max / 2)}`.trim();
}
export function parseTest(answer, py = false) {
  const code = (answer.match(/```[^\n]*\n([\s\S]*?)\n?```/) || answer.match(/```[^\n]*\n([\s\S]+)$/))?.[1]?.replace(/\s+$/, '') || '';
  if (!code || code.split('\n').length > 60) return '';
  // Imports the file already has would clash, so only the test itself is kept.
  const body = code.split('\n').filter((l) => !/^\s*(import\b.*(from\s*)?['"]|import \w|from \S+ import|(const|let|var) .*=\s*require\()/.test(l)).join('\n').trim();
  if (!(py ? /^\s*(async )?def test_/m : /^\s*(test|it|describe)(\.\w+)?\s*\(/m).test(body)) return '';
  return /\b(assert|expect|should|t\.(is|equal|deepEqual|true|false))/.test(body) && !/\.(skip|only|todo)\b|\bpytest\.(skip|mark\.skip)/.test(body) ? body : '';
}
export function append(repo, file, body) {
  const p = path.join(repo, file), before = fs.readFileSync(p, 'utf8');
  fs.writeFileSync(p, `${before.replace(/\s*$/, '')}\n${/\.py$/.test(file) ? '\n' : ''}\n${body}\n`);
  return () => fs.writeFileSync(p, before);
}
