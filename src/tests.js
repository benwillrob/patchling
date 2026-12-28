import fs from 'node:fs';
import path from 'node:path';

// Running a whole test suite takes minutes. The few files that cover the code being changed take seconds.
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const q = (s) => `'${s.replace(/'/g, "'\\''")}'`;
const bare = (f) => path.basename(f).toLowerCase().replace(/([._-](test|spec))?\.[a-z]+$/, '').replace(/^test[_-]/, '');
const family = (f) => (/\.(m|c)?[jt]sx?$/.test(f) ? 'js' : path.extname(f));
const BROWSER = /@playwright\/test|['"](?:playwright(?:-core)?|selenium-webdriver)['"]|\bcypress\b|\bcy\.visit\b|puppeteer/;

// Test files for a source file, the closest first: the same name, or one that loads it.
export function related(repo, tests, file, name = '', max = 4) {
  const own = bare(file), esc = own.replace(/[^\w]/g, '\\$&'), loads = new RegExp(`[/'". ]${esc}(\\.\\w+)?['"\\s]`, 'i');
  return tests.filter((t) => family(t) === family(file) && /\.\w+$/.test(t)).slice(0, 1500).map((t) => {
    const text = read(path.join(repo, t)); if (!/\b(test|it|describe)\s*[(.]|def test_|func Test|unittest/.test(text) || BROWSER.test(text.slice(0, 4000))) return { t, n: 0 };
    const near = path.dirname(t) === path.dirname(file) ? 1 : 0, hit = (bare(t) === own ? 4 : 0) + (own !== 'index' && loads.test(text) ? 2 : 0) + (name.length > 3 && text.includes(name) ? 2 : 0);
    return { t, n: hit && hit + near - text.length / 1e7 };
  }).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, max).map((x) => x.t);
}

// The command that runs only these test files, or nothing when the project's way of testing is not one we know.
export function commandFor(repo, files, whole = '') {
  if (!files.length) return '';
  if (files.every((f) => f.endsWith('.py'))) return / -m pytest\b/.test(whole) ? `${whole.replace(/\s-m pytest\b.*/, ' -m pytest -q -x')} ${files.map(q).join(' ')}` : '';
  if (files.every((f) => f.endsWith('_test.go'))) return `go test ${[...new Set(files.map((f) => q('./' + path.dirname(f))))].join(' ')}`;
  if (!files.every((f) => family(f) === 'js') || !/^npm (run --silent )?test/.test(whole)) return '';
  // In a project of several packages, the package that holds the test knows how to run it.
  const homeOf = (f) => { let d = path.dirname(f); while (d !== '.' && !JSON.parse(read(path.join(repo, d, 'package.json')) || '{}').scripts?.test) d = path.dirname(d); return d; };
  let dir, script; try { dir = homeOf(files[0]); files = files.filter((f) => homeOf(f) === dir); script = JSON.parse(read(path.join(repo, dir, 'package.json')) || '{}').scripts?.test || ''; } catch { return ''; }
  const list = files.map((f) => q(path.relative(dir, f))).join(' '), at = dir === '.' ? '' : `cd ${q(dir)} && `;
  const bin = (n) => { for (let d = dir; ; d = path.dirname(d)) { if (fs.existsSync(path.join(repo, d, 'node_modules/.bin', n))) return path.relative(dir, path.join(d, 'node_modules/.bin', n)) || n; if (d === '.') return ''; } };
  const part = script.split(/&&|;|\|\|/).map((s) => s.trim()).find((s) => /\b(vitest|jest|mocha|ava)\b|\bnode\b.*--test\b/.test(s)); if (!part) return '';
  const env = part.match(/^(?:cross-env\s+)?((?:[A-Z_][A-Z0-9_]*=\S+\s+)*)/)?.[1] || '', config = part.match(/(?:--config|-c)[ =](\S+)/)?.[1], cfg = config ? ` --config ${q(config)}` : '';
  if (/\bnode\b.*--test\b/.test(part)) { // keep its options, drop its list of files
    const flags = [...part.slice(part.indexOf('node') + 4).matchAll(/\s(--?(?:import|require|loader|r|experimental-loader)[ =]\S+|--[\w-]+(?:=\S+)?)/g)].map((m) => m[1]).filter((f) => !/^--test($|-reporter|-coverage)|^--experimental-test-coverage/.test(f));
    return `${at}${env}node ${[...flags, '--test'].join(' ')} ${list}`;
  }
  const tool = part.match(/\b(vitest|jest|mocha|ava)\b/)[1], b = bin(tool); if (!b) return '';
  const run = b.startsWith('.') || b.includes('/') ? b : `./${b}`;
  if (tool === 'jest' && /experimental-vm-modules/.test(part) && !env) return '';
  return `${at}${env}${run} ${{ vitest: `run${cfg} --bail=1`, jest: `--watchman=false --bail${cfg} --runTestsByPath`, mocha: `--bail${cfg}`, ava: '--fail-fast' }[tool]} ${list}`;
}
// A few small test files, to see quickly whether tests run on this Mac at all.
export const smallest = (repo, tests) => tests.filter((t) => /\.((m|c)?[jt]sx?|py)$/.test(t)).map((t) => ({ t, text: read(path.join(repo, t)) }))
  .filter((x) => /\b(test|it|describe)\s*[(.]|def test_/.test(x.text) && !BROWSER.test(x.text.slice(0, 4000))).sort((a, b) => a.text.length - b.text.length).slice(0, 2).map((x) => x.t);
