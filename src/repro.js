import fs from 'node:fs';
import path from 'node:path';

// The proof of a fix is the bug itself: it happens with the old code and no longer happens with the new.
// The model writes a few lines that do what the report describes. They run at the end of a copy of the faulty
// file, so they can reach everything in it, also what it does not export.
const JS = /\.(m|c)?js$/, TS = /\.([mc]?ts|tsx|jsx)$/, PY = /\.py$/;
export const canTry = (file) => (JS.test(file) || TS.test(file) || PY.test(file)) && !/\.d\.ts$/.test(file);
const SLOW = /\b(freez\w*|froze\w*|hang\w*|hung|infinite|endless|never (ends?|finish\w*|returns?|stops?)|loops? forever|stuck|quadratic|time[sd]? ?out)\b/i;

export const REPRO = (safe) => `You write a few lines of code that show whether a bug happens. ${safe}
The file with the code is already loaded, so call its functions directly. Do not import them and do not write them again.
Do what the report describes, then call expect(actual, correct). The correct value is what the report says should happen, not what the code does now. When the report names the correct result, copy it from there.
Reply with only the lines, in one code block. This is an example for a different bug:
\`\`\`
const total = sumPrices([1, 2, 3]);
expect(total, 6);
\`\`\`
If it can only be seen on a screen or needs a server, reply CANNOT and the reason.`;

const names = (text) => new Set([...text.matchAll(/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|def|async def)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]));
// Reads the check out of an answer, and refuses ones that could not show anything about this file.
export function parseRepro(answer, file, text) {
  const code = (answer.match(/```[^\n]*\n([\s\S]*?)\n?```/) || answer.match(/```[^\n]*\n([\s\S]+)$/))?.[1]?.replace(/\s+$/, '') || '';
  if (!code) return /\bCANNOT\b/.test(answer) ? { cannot: answer.replace(/[^]*?\bCANNOT\b[\s:.,-]*/, '').replace(/\s+/g, ' ').slice(0, 200) || 'It cannot be tried here.' } : { error: 'There was no code block.' };
  const js = !PY.test(file), body = js ? code.split('\n').filter((l) => !/^\s*import\b.*['"]/.test(l)).join('\n').trim() : code;
  if (body.split('\n').length > 40) return { error: 'It is too long. Write at most 40 lines.' };
  if (!/\bexpect\s*\(/.test(body)) return { error: 'It never calls expect(actual, correct).' };
  if (/\bsumPrices\b/.test(body) && !/\bsumPrices\b/.test(text)) return { error: 'That is the example. Write the lines for this bug.' };
  const own = names(text), again = [...body.matchAll(/^\s*(?:async\s+)?(?:function\*?|class|def|async def)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]).filter((n) => own.has(n));
  if (again.length) return { error: `It writes ${again[0]} again. Call the one in the file.` };
  const plain = body.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, '');
  if (own.size && ![...own].some((n) => new RegExp(`(^|[^\\w$.])${n.replace(/\$/g, '\\$')}(?![\\w$])`).test(plain))) return { error: `It does not use anything from ${file}.` };
  return { body };
}

const q = (s) => `'${s.replace(/'/g, "'\\''")}'`;
const TAIL_JS = (body) => `
;async function patchlingCheck(expect) {
${body}
}
{
  const same = process.getBuiltinModule('node:util').isDeepStrictEqual, show = (v) => process.getBuiltinModule('node:util').inspect(v, { depth: 4, breakLength: 200 }).slice(0, 300);
  let asked = 0, wrong = 0;
  const end = (word, text) => { process.getBuiltinModule('node:fs').writeSync(1, '\\nPATCHLING ' + word + ' ' + text + '\\n'); process.exit(0); };
  // A pattern is tried on the text. Compared as a value it would never be right.
  const fits = (actual, correct) => (correct instanceof RegExp && !(actual instanceof RegExp) ? new RegExp(correct.source, correct.flags.replace(/[gy]/g, '')).test(String(actual)) : same(actual, correct));
  const expect = (actual, correct) => { asked++; if (!fits(actual, correct) && wrong++ < 4) process.getBuiltinModule('node:fs').writeSync(1, '\\nPATCHLING BUG ' + JSON.stringify('expected ' + show(correct) + ', got ' + show(actual)) + '\\n'); };
  patchlingCheck(expect).then(() => end(asked ? 'FINE' : 'ERROR', asked ? '' : 'expect was never reached'), (e) => end('ERROR', String(e && e.stack || e).slice(0, 900)));
}
`;
const TAIL_PY = (body) => {
  const wait = /\bawait\b/.test(body);
  return `

${wait ? 'async ' : ''}def _patchling_check(expect):
${body.split('\n').map((l) => (l.trim() ? `    ${l}` : l)).join('\n')}


def _patchling_run():
    import json, os, sys, traceback
    asked, wrong = [], []
    def end(word, text):
        sys.stdout.write("\\nPATCHLING " + word + " " + text + "\\n"); sys.stdout.flush(); os._exit(0)
    def expect(actual, correct=True):
        asked.append(1)
        fits = bool(correct.search(str(actual))) if type(correct).__name__ == 'Pattern' and type(actual).__name__ != 'Pattern' else actual == correct
        if not fits and len(wrong) < 4:
            wrong.append(1)
            sys.stdout.write("\\nPATCHLING BUG " + json.dumps("expected " + repr(correct)[:300] + ", got " + repr(actual)[:300]) + "\\n"); sys.stdout.flush()
    try:
        ${wait ? 'import asyncio; asyncio.run(_patchling_check(expect))' : '_patchling_check(expect)'}
    except BaseException:
        end("ERROR", traceback.format_exc()[-900:])
    end("FINE" if asked else "ERROR", "" if asked else "expect was never reached")


_patchling_run()
`;
};

// A throwaway copy of the project to try the bug in. Code under test may save files, and the next try would read
// them back and see the old bug, or they would end up in the pull request. Installed packages are linked, not copied.
const LINKED = new Set(['node_modules', '.venv', 'venv']), LEFT_OUT = new Set(['.git', 'target', '.build', 'DerivedData']);
export function isolate(repo, room) {
  fs.rmSync(room, { recursive: true, force: true });
  const copy = (from, to) => {
    fs.mkdirSync(to, { recursive: true });
    for (const e of fs.readdirSync(from, { withFileTypes: true })) {
      const a = path.join(from, e.name), b = path.join(to, e.name);
      if (LEFT_OUT.has(e.name)) continue;
      if (LINKED.has(e.name)) fs.symlinkSync(a, b);
      else if (e.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(a), b);
      else if (e.isDirectory()) copy(a, b);
      else if (e.isFile()) fs.copyFileSync(a, b, fs.constants.COPYFILE_FICLONE);
    }
  };
  copy(repo, room); fs.mkdirSync(path.join(room, '.patchling-home'), { recursive: true });
  return { inside: (command) => `cd ${q(room)} && export HOME="$PWD/.patchling-home" TMPDIR="$PWD/.patchling-home/" && ${command}`, clean: () => fs.rmSync(room, { recursive: true, force: true }) };
}

const HOOK = `import { registerHooks, createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL, fileURLToPath } from 'node:url';
const ends = ['', '.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.cjs', '.json', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'], short = [];
for (const f of ['tsconfig.json', 'tsconfig.app.json', 'jsconfig.json']) try {
  const o = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\\s*\\/\\/.*$/gm, '').replace(/,(\\s*[}\\]])/g, '$1')).compilerOptions || {};
  for (const [k, v] of Object.entries(o.paths || {})) short.push([k.replace(/\\*$/, ''), path.resolve(o.baseUrl || '.', v[0].replace(/\\*$/, ''))]);
} catch {}
if (!short.some(([k]) => k === '@/')) short.push(['@/', path.resolve('src')]);
const find = (p) => { for (const e of ends) try { if (fs.statSync(p + e).isFile()) return pathToFileURL(p + e).href; } catch {} if (/\\.jsx?$/.test(p)) for (const e of ['.ts', '.tsx']) try { fs.statSync(p.replace(/\\.jsx?$/, e)); return pathToFileURL(p.replace(/\\.jsx?$/, e)).href; } catch {} };
// TypeScript and JSX go through the project's own compiler, when it has one. Node itself only removes simple types.
let ts = null; try { ts = createRequire(path.resolve('package.json'))('typescript'); } catch {}
registerHooks({
  resolve(name, at, next) {
    try { return next(name, at); } catch (e) {
      const s = short.find(([k]) => k && name.startsWith(k)), from = at.parentURL?.startsWith('file:') ? path.dirname(fileURLToPath(at.parentURL)) : process.cwd();
      const url = /^\\.{1,2}(\\/|$)/.test(name) ? find(path.resolve(from, name)) : s && find(path.join(s[1], name.slice(s[0].length)));
      if (url) return { url, shortCircuit: true }; throw e;
    }
  },
  load(url, at, next) {
    if (/\\.(css|scss|sass|less|svg|png|jpe?g|gif|webp|woff2?|mp3|mp4)(\\?.*)?$/.test(url)) return { format: 'module', source: 'export default "";', shortCircuit: true };
    if (url.endsWith('.json')) return { format: 'module', source: 'export default ' + fs.readFileSync(new URL(url), 'utf8'), shortCircuit: true };
    if (ts?.transpileModule && /^file:.*\\.([mc]?ts|tsx|jsx)$/.test(url) && !url.includes('/node_modules/')) {
      const file = fileURLToPath(url), o = { module: 99, target: 99, jsx: 4, esModuleInterop: true };
      return { format: 'module', source: ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, compilerOptions: o }).outputText, shortCircuit: true };
    }
    return next(url, at);
  },
});
`;

// Writes the copy with the check at its end. Gives the command that runs it and a way to clean up.
export function prepare(repo, file, body, python = 'python3') {
  const dir = path.dirname(file), ext = path.extname(file), py = PY.test(file), base = path.basename(file, ext).replace(/[^\w]/g, '_');
  const copy = path.join(dir, `patchling_check_${base}${ext}`), text = fs.readFileSync(path.join(repo, file), 'utf8'), made = [copy];
  let command;
  if (py) {
    let top = dir; while (top !== '.' && fs.existsSync(path.join(repo, top, '__init__.py'))) top = path.dirname(top);
    if (top === dir && dir !== '.' && /^\s*from\s+\./m.test(text)) top = path.dirname(dir);
    const name = path.relative(top, copy).replace(/\.py$/, '').split(path.sep).join('.'), bin = fs.existsSync(path.join(repo, '.venv/bin/python')) ? '.venv/bin/python' : q(python);
    command = `${bin} -c 'import sys, importlib; sys.path[:0] = sys.argv[1:3]; importlib.import_module(sys.argv[3])' ${q(top)} . ${q(name)}`;
  } else if (TS.test(file) && fs.existsSync(path.join(repo, 'node_modules/.bin/esbuild'))) {
    const out = `${copy}.mjs`; made.push(out);
    command = `node_modules/.bin/esbuild ${q(copy)} --bundle --platform=node --format=esm --packages=external --loader:.css=empty --loader:.svg=text --loader:.png=empty --log-level=error --outfile=${q(out)} && node ${q(out)}`;
  } else {
    // Projects leave out file endings and use short names such as "@/lib", which Node does not follow by itself.
    const hook = `${copy}.hook.mjs`; made.push(hook); fs.writeFileSync(path.join(repo, hook), HOOK);
    command = `node --no-warnings --import ./${q(hook)} ${q(copy)}`;
  }
  // Whatever a script does when it is started directly should not run here.
  fs.writeFileSync(path.join(repo, copy), text.replace(/^#!.*/, '') + (py ? TAIL_PY(body) : TAIL_JS(body)));
  return { command, clean: () => { for (const f of made) fs.rmSync(path.join(repo, f), { force: true }); } };
}
// What a run says: the bug happens, everything is fine, or the check itself does not work.
export function readRun(run, issueText) {
  // Every wrong result is listed, so that a later run can be compared with this one. They count whatever happens after them.
  const wrong = [...run.out.matchAll(/^PATCHLING BUG (".*")$/gm)].map((w) => { try { return JSON.parse(w[1]); } catch { return w[1]; } });
  if (wrong.length) return { state: 'happens', said: wrong.join('; '), wrong };
  const m = run.out.match(/PATCHLING (FINE|ERROR) ?([^]*)/), said = (m?.[2] || run.out).trim().slice(0, 900);
  if (run.timedOut) return SLOW.test(issueText) ? { state: 'happens', said: 'It never finished.' } : { state: 'broken', said: 'It did not finish in time.' };
  if (m?.[1] === 'FINE') return { state: 'fine', said: 'Everything is as it should be.' };
  // A crash is the bug when the report shows the same message. Otherwise the check is at fault.
  const error = said.match(/^\s*(?:\w*(?:Error|Exception)\w*): (.+)$/m)?.[1]?.trim() || '';
  if (m && error.length > 11 && issueText.includes(error)) return { state: 'happens', said: `It crashes: ${error}` };
  return { state: 'broken', said: said || 'It stopped without an answer.' };
}

// A check that still fails is not always right: the model wrote what it expects. The same wrong result as before means
// the bug is still there. A different result may be a good fix that the check did not foresee, so it is compared with the report.
export const stillThere = (before = [], now = []) => !now.length || !before.length || now.some((w) => before.includes(w));
export const FAIR = (safe) => `You compare what a program does now with what a bug report asks for. ${safe}
A small test was written for the report. Its expected value is a guess and can be wrong. Ignore it where the report does not ask for exactly that.
A name the report gives after "such as" or "for example" is a suggestion: another result that does what is asked is also right.
First say in one sentence what the report asks for. Then reply with YES if every result now does that, or NO if one does not.`;
