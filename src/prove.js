import fs from 'node:fs';
import path from 'node:path';

// A small model's opinion of its own fix is weak evidence. A test that fails without the fix and passes
// with it is strong evidence, so the model is asked for one, and the app does the checking.
const bare = (f) => path.basename(f).toLowerCase().replace(/([._-](test|spec))?\.[a-z]+$/, '').replace(/^test[_-]/, '');
const family = (f) => (/\.(m|c)?[jt]sx?$/.test(f) ? 'js' : path.extname(f));
export const canAppend = (f) => /\.((m|c)?[jt]sx?|py)$/.test(f); // languages where a test can simply go at the end of a file

// The test file that belongs to a source file: by name first, then one that mentions it.
// Only a new test that ran and got a wrong result speaks against the fix. One that crashed, or that broke another
// test in the same file, says nothing about it.
const COULD_NOT_RUN = /\b(SyntaxError|IndentationError|TabError|ReferenceError|NameError|ImportError|ModuleNotFoundError|ERR_MODULE_NOT_FOUND|Cannot find (module|name)|is not defined|undefined: |cannot find symbol|PARSE_ERROR|Parse failure|Transform failed|Failed to (parse|resolve|load)|No test suite found)\b/;
const WRONG = /AssertionError|ERR_ASSERTION|^E\s+assert\b|\bexpect\(.*\)\.|^\s*Expected\b.*:/m;
const titles = (body) => [...body.matchAll(/\b(?:test|it)\s*\(\s*(['"`])((?:\\.|(?!\1).)+)\1|def (test_\w+)/g)].map((m) => m[3] || m[2].replace(/\\(.)/g, '$1'));
export const speaksAgainst = (run, body) => run.code !== 0 && !run.timedOut && !COULD_NOT_RUN.test(run.out) && WRONG.test(run.out)
  && titles(body).some((t) => run.out.split('\n').some((l) => /✖|×|✕|●|FAIL|not ok|^_+ /.test(l) && l.includes(t)));

// Import statements at the top level, and the names they bring in.
const JS_IMPORT = /^import\s+(?:type\s+)?(?:[^'";]+?\s+from\s+)?['"][^'"\n]+['"];?|^(?:const|let|var)\s+(?:\{[^}]*\}|[\w$]+)\s*=\s*require\([^)\n]*\);?/gm;
const PY_IMPORT = /^import\s+[^\n]+|^from\s+\S+\s+import\s+(?:\([^)]*\)|[^\n]+)/gm;
const importsIn = (text, py) => text.match(py ? PY_IMPORT : JS_IMPORT) || [];
// Every name with the statement that brings in only that name.
function single(line, py) {
  const list = (s) => s.replace(/#.*$/gm, '').split(',').map((x) => x.trim()).filter(Boolean), last = (s) => s.split(/\s+as\s+|\s*:\s*/).at(-1).trim();
  if (py) {
    const f = line.match(/^from\s+(\S+)\s+import\s+\(?([^)]*)/);
    return f ? list(f[2]).map((n) => ({ name: last(n), line: `from ${f[1]} import ${n}` })) : list(line.replace(/^import\s+/, '')).map((n) => ({ name: last(n).split('.')[0], line: `import ${n}` }));
  }
  const from = line.match(/(['"][^'"\n]+['"])\)?;?$/)?.[1], r = line.match(/^(?:const|let|var)\s+(?:\{([^}]*)\}|([\w$]+))/);
  if (r) return r[2] ? [{ name: r[2], line }] : list(r[1]).map((n) => ({ name: last(n), line: `const { ${n} } = require(${from});` }));
  const what = line.match(/^import\s+(?:type\s+)?([^'"]+?)\s+from\s/)?.[1]; if (!what) return [{ name: '', line }];
  const named = what.match(/\{([^}]*)\}/)?.[1], rest = list(what.replace(/\{[^}]*\}/, ''));
  return [...rest.map((n) => ({ name: last(n), line: `import ${n} from ${from};` })), ...list(named || '').map((n) => ({ name: last(n), line: `import { ${n} } from ${from};` }))];
}
const taken = (text, py) => new Set([...importsIn(text, py).flatMap((l) => single(l, py)).map((x) => x.name), ...[...text.matchAll(/^(?:export\s+)?(?:const|let|var|(?:async\s+)?function|class|def)\s+([\w$]+)|^(\w+)\s*=/gm)].map((m) => m[1] || m[2])]);

// The name a crashed test did not have, and the line that brings it in: as the project does it elsewhere, or from the
// file that defines it. Nothing when it is not clear.
export const lacking = (out) => out.match(/ReferenceError(?: \[\w+\])?: ([\w$]+) is not defined|NameError: (?:global )?name '(\w+)' is not defined/)?.slice(1).find(Boolean) || '';
const STDLIB = new Set('os sys re json types time math random datetime pathlib tempfile subprocess threading io itertools functools collections contextlib inspect importlib textwrap copy asyncio logging shutil unittest pytest'.split(' '));
export function importFor(repo, files, test, name, source) {
  const py = /\.py$/.test(test), read = (f) => { try { return fs.readFileSync(path.join(repo, f), 'utf8'); } catch { return ''; } };
  const all = [source, ...files.filter((f) => f !== source && f !== test && family(f) === family(source) && canAppend(f))].slice(0, 3000).map((f) => ({ f, text: read(f) })).filter((x) => x.text.includes(name));
  const moved = (from, line) => line.replace(/(['"])(\.\.?\/[^'"]*)\1/, (_, q, to) => { const r = path.posix.relative(path.posix.dirname(test), path.posix.join(path.posix.dirname(from), to)); return `${q}${r.startsWith('.') ? r : `./${r}`}${q}`; });
  const word = name.replace(/\$/g, '\\$');
  for (const { f, text } of all) for (const l of importsIn(text, py)) { const x = single(l, py).find((s) => s.name === name); if (x && !/^from\s+\./.test(x.line)) return moved(f, x.line); }
  if (py && STDLIB.has(name)) return `import ${name}`;
  const own = all.filter(({ text }) => (py ? new RegExp(`^(?:class|(?:async )?def)\\s+${word}\\b`, 'm') : new RegExp(`^export\\s+(?:async\\s+)?(?:function\\s*\\*?|class|const|let)\\s+${word}(?![\\w$])|^export\\s*\\{[^}]*\\b${word}\\b[^}]*\\}(?!\\s*from)`, 'm')).test(text)), at = own.find((x) => x.f === source) || (own.length === 1 && own[0]);
  if (!at) return '';
  if (!py) return moved('x', `import { ${name} } from './${/\.tsx?$/.test(at.f) ? at.f.replace(/\.tsx?$/, '') : at.f}';`);
  // The package starts at the highest folder that has an __init__.py.
  const parts = at.f.replace(/\.py$/, '').split('/'); let from = parts.length - 1;
  while (from > 0 && fs.existsSync(path.join(repo, ...parts.slice(0, from), '__init__.py'))) from--;
  return `from ${parts.slice(from).filter((p) => p !== '__init__').join('.')} import ${name}`;
}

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
export function parseTest(answer, py = false, have = '') {
  const code = (answer.match(/```[^\n]*\n([\s\S]*?)\n?```/) || answer.match(/```[^\n]*\n([\s\S]+)$/))?.[1]?.replace(/\s+$/, '') || '';
  if (!code || code.split('\n').length > 60) return '';
  // A name the file already has would clash. Every other import stays, or the test could not run.
  const known = taken(have, py), mine = new Set(), fresh = importsIn(code, py).flatMap((l) => single(l, py)).filter((x) => x.name && !known.has(x.name) && !mine.has(x.name) && mine.add(x.name)).map((x) => x.line);
  const only = code.replace(py ? PY_IMPORT : JS_IMPORT, '').trim(), body = [...fresh, ...(fresh.length ? [''] : []), only].join('\n');
  if (!(py ? /^\s*(async )?def test_/m : /^\s*(test|it|describe)(\.\w+)?\s*\(/m).test(body)) return '';
  return /\b(assert|expect|should|t\.(is|equal|deepEqual|true|false))/.test(body) && !/\.(skip|only|todo)\b|\bpytest\.(skip|mark\.skip)/.test(body) ? body : '';
}
export function append(repo, file, body) {
  const p = path.join(repo, file), before = fs.readFileSync(p, 'utf8');
  fs.writeFileSync(p, `${before.replace(/\s*$/, '')}\n${/\.py$/.test(file) ? '\n' : ''}\n${body}\n`);
  return () => fs.writeFileSync(p, before);
}
