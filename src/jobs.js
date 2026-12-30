import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { awakeMs } from './awake.js';
import { JOBS, WORK, settings, readJSON, writeJSON } from './config.js';
import * as github from './github.js';
import { solve } from './agent.js';
import { unload } from './model.js';
import { taken } from './turns.js';
import { related, commandFor, smallest } from './tests.js';
import { runSandboxed } from './sandbox.js';
import { exec } from './exec.js';
import { clip } from './tools.js';
import * as library from './library.js';
import { TEST } from './locate.js';
import { absent, createAids, inWords } from './aids.js';
import { bench } from './bench.js';
import { prBody, holdReason, blockReason, quiet, refusesAI, RULES } from './report.js';

export const jobs = new Map();
for (const f of fs.readdirSync(JOBS).filter((f) => f.endsWith('.json'))) {
  const j = readJSON(path.join(JOBS, f), null);
  if (!j) continue;
  if (j.status === 'running') { j.status = 'queued'; j.log = []; }
  if (j.status === 'publishing') j.status = 'review';
  jobs.set(j.id, j);
}
export const worker = { paused: false, waiting: '', current: null };
let abort = null;
const save = (j) => writeJSON(path.join(JOBS, j.id + '.json'), j);
const dirOf = (j) => path.join(WORK, j.id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const onPath = (tool) => process.env.PATH.split(':').some((d) => d && fs.existsSync(path.join(d, tool)));
// Every Python on this Mac, newest first. Plain "python3" is often an old one.
export function pythons() {
  const found = new Map();
  for (const d of [...process.env.PATH.split(':'), '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean)) {
    let names = []; try { names = fs.readdirSync(d); } catch {}
    for (const n of names) { const m = n.match(/^python3\.(\d+)$/); if (m && !found.has(+m[1])) found.set(+m[1], path.join(d, n)); }
  }
  return [...found].sort((a, b) => b[0] - a[0]).map(([minor, file]) => ({ minor, file }));
}
// Whether Python 3.<minor> fits a rule like ">=3.10,<3.14".
export const fits = (rule, minor) => (rule || '').split(',').every((part) => {
  const m = part.trim().match(/^(>=|<=|==|!=|~=|>|<)\s*3(?:\.(\d+))?(\.\*|\.\d+)?/); if (!m || m[2] === undefined) return true;
  const n = +m[2], patch = !!m[3] && m[3] !== '.*' && m[3] !== '.0';
  return { '>=': minor >= n, '<=': minor <= n, '==': minor === n, '!=': patch || minor !== n, '~=': m[3] ? minor === n : minor >= n, '>': patch ? minor >= n : minor > n, '<': patch ? minor <= n : minor < n }[m[1]];
});
// Why pip could not install something, in one line. `newest` is the newest Python that a package it needs has a version for,
// when this one (3.<minor>) is too new for it. pip then lists the versions it passed over, with the Pythons they are for.
export function pipSaid(out, minor) {
  const wanted = out.match(/No matching distribution found for ([\w.-]+)/)?.[1], tops = wanted ? [...out.matchAll(/Requires-Python ([^;\n]+)/g)].map((m) => +m[1].match(/<\s*3\.(\d+)/)?.[1] - 1).filter((n) => n < minor) : [];
  const newest = tops.length ? Math.max(...tops) : null, last = out.split('\n').map((l) => l.trim()).filter((l) => /^(ERROR|error|E):?\s/.test(l) && !/^ERROR: Ignored/.test(l)).at(-1) || '';
  return { newest, why: wanted ? `${wanted}, which it needs, has no version for ${newest ? `Python 3.${minor}` : 'this Mac'}.` : clip(last.replace(/^(ERROR|error|E):?\s*/, ''), 200) };
}
const INSTALL = { pnpm: 'brew install pnpm', yarn: 'brew install yarn', bun: 'brew install oven-sh/bun/bun', cargo: 'brew install rust', go: 'brew install go' };

// How to set a project up and check it. "check" says whether that check is its tests or only its build, "needs" names a tool that is missing.
export function detect(repo, { has: tool = onPath, python = pythons() } = {}) {
  const has = (f) => fs.existsSync(path.join(repo, f)), read = (f) => { try { return fs.readFileSync(path.join(repo, f), 'utf8'); } catch { return ''; } };
  const out = { setups: [], test: '', check: 'test', needs: '', others: [], extras: () => '' }, need = (t) => { if (!tool(t)) out.needs = t; };
  if (has('package.json')) {
    const p = readJSON(path.join(repo, 'package.json'), {}), scripts = p.scripts || {};
    const deps = Object.keys({ ...p.dependencies, ...p.devDependencies }).length;
    const lock = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lock') || has('bun.lockb') ? 'bun' : '';
    // With two lock files, the one whose tool is here will do.
    const by = has('package-lock.json') && (!lock || !tool(lock)) ? 'npm' : lock;
    // A project of several packages can have nothing to install at the top and still need it.
    if (deps || by || p.workspaces) { out.setups = [by === 'npm' ? 'npm ci --no-audit --no-fund' : by ? `${by} install --frozen-lockfile` : 'npm install --no-audit --no-fund --no-package-lock']; if (by) need(by);
      // A package that will not compile here should not take all the others down with it.
      out.setups.push(`${out.setups[0]} --ignore-scripts`); }
    if (scripts.test && !scripts.test.includes('no test specified')) out.test = 'npm test --silent';
    else {
      // No tests: that it still builds is the next best thing to know.
      const s = ['typecheck', 'type-check', 'check-types', 'tsc', 'build', 'compile'].find((n) => scripts[n]);
      // Some builds download things, which is not possible here. Then checking the types still works.
      const ways = [s && `npm run --silent ${s}`, has('tsconfig.json') && (deps || by) && 'node_modules/.bin/tsc --noEmit'].filter(Boolean);
      out.test = ways[0] || ''; out.others = ways.slice(1); out.check = out.test ? 'build' : 'test';
    }
  } else if (has('Cargo.toml')) { out.setups = ['cargo fetch']; out.test = 'cargo test --offline -q'; need('cargo'); }
  else if (has('go.mod')) { out.setups = ['go mod download']; out.test = 'go test ./...'; need('go'); }
  else if (has('pyproject.toml') || has('requirements.txt') || has('setup.py')) {
    const toml = read('pyproject.toml'), rule = toml.match(/^\s*requires-python\s*=\s*["']([^"']+)/m)?.[1] || read('setup.py').match(/python_requires\s*=\s*["']([^"']+)/)?.[1];
    const part = (name) => toml.split(new RegExp(`^\\[${name}\\]`, 'm'))[1]?.split(/^\[/m)[0] || '', named = (text) => ['test', 'tests', 'testing', 'dev'].find((n) => new RegExp(`^\\s*["']?${n}["']?\\s*=`, 'm').test(text));
    const extra = named(part('project\\.optional-dependencies')), group = named(part('dependency-groups')), pip = '.venv/bin/python -m pip install -q';
    const install = [has('requirements.txt') && `${pip} -r requirements.txt`, (has('setup.py') || /^\[(project|build-system)\]/m.test(toml)) && `${pip} -e '.${extra ? `[${extra}]` : ''}'`, group && `${pip} --group ${group}`].filter(Boolean);
    // Tests that miss a module get the optional part of the project that brings it.
    out.extras = (said) => {
      const missing = [...said.matchAll(/No module named '([\w]+)/g)].map((m) => m[1].toLowerCase()), flat = (t) => t.toLowerCase().replace(/[-_.]/g, '');
      const lists = [...part('project\\.optional-dependencies').matchAll(/^\s*["']?([\w.-]+)["']?\s*=\s*\[([^]*?)\](?=\s*(?:#.*)?$)/gm)];
      const want = [...new Set(missing.map((m) => lists.filter(([, , l]) => [...l.matchAll(/["']([\w.-]+)/g)].some((x) => flat(x[1]) === flat(m))).sort((a, b) => a[2].length - b[2].length)[0]?.[1]).filter(Boolean))];
      return want.length ? `${pip} -e '.[${want.join(',')}]'` : '';
    };
    const ok = python.filter((x) => fits(rule, x.minor));
    if (python.length && !ok.length) out.needs = `Python ${rule}`;
    // Newest first. The very newest can be too new for a package, so an older one gets a turn when setup fails.
    const by = (x) => [`${x} -m venv --clear .venv`, `${pip} -U pip pytest`, ...install].join(' && ');
    out.setups = (ok.length ? ok.slice(0, 3).map((x) => x.file) : ['python3']).map(by); out.minors = ok.slice(0, 3).map((x) => x.minor);
    // The newest Python here that is no newer than 3.<most>.
    out.older = (most) => { const x = ok.find((p) => p.minor <= most); return x && { setup: by(x.file), minor: x.minor }; };
    out.test = '.venv/bin/python -m pytest -q';
  } else if (has('Package.swift')) out.test = 'swift test --disable-sandbox';
  // Plain Python projects use the built-in test runner and need nothing installed.
  if (!out.test) for (const d of ['tests', 'test']) {
    let names = []; try { names = fs.readdirSync(path.join(repo, d)); } catch {}
    if (names.some((f) => /^test.*\.py$/.test(f))) { out.test = `${python[0]?.file || 'python3'} -m unittest discover -s ${d}${names.includes('__init__.py') ? ' -t .' : ''}`; out.check = 'test'; break; }
  }
  return out;
}

export function enqueue(repo, number, title, extra = {}) {
  const old = [...jobs.values()].find((j) => j.repo === repo && j.number === number && ['queued', 'running', 'review', 'publishing'].includes(j.status));
  if (old) return old;
  const j = { id: crypto.randomUUID().slice(0, 8), repo, number, title, status: 'queued', created: Date.now(), log: [], ...extra };
  jobs.set(j.id, j); save(j); return j;
}

const sysctl = (n) => { try { return +execFileSync('/usr/sbin/sysctl', ['-n', n], { encoding: 'utf8' }); } catch { return 0; } };
const onBattery = () => { try { return execFileSync('/usr/bin/pmset', ['-g', 'batt'], { encoding: 'utf8' }).includes('Battery Power'); } catch { return false; } };

// Runs before every model step: gives memory back while paused, on battery, or when macOS is short of it.
async function gate() {
  for (;;) {
    if (abort?.signal.aborted) throw new Error('stopped');
    const why = worker.paused ? 'Paused' : settings.pluggedInOnly && onBattery() ? 'Waiting for power' : sysctl('kern.memorystatus_vm_pressure_level') >= 4 ? 'Waiting: your Mac is low on memory' : taken() ? `Waiting for ${taken()} to finish` : '';
    worker.waiting = why;
    if (!why) return;
    unload(); await sleep(3000);
  }
}
export function setPaused(p) { worker.paused = p; if (p) unload(); }

// What the project is, in its own words, for the interpret stage.
function aboutProject(repo) {
  const read = (f) => { try { return fs.lstatSync(path.join(repo, f)).isFile() ? fs.readFileSync(path.join(repo, f), 'utf8') : ''; } catch { return ''; } };
  const readme = fs.readdirSync(repo).find((f) => /^readme(\.\w+)?$/i.test(f)); let what = '';
  try { what = JSON.parse(read('package.json')).description || ''; } catch {}
  return clip([what, readme && read(readme).replace(/<[^>]*>|!?\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1800)].filter(Boolean).join('\n'), 2000);
}

// What the project asks of people who send changes.
function rulesOf(repo) {
  return ['.', '.github', 'docs'].flatMap((d) => { try { return fs.readdirSync(path.join(repo, d)).filter((f) => RULES.test(f)).map((f) => path.join(repo, d, f)); } catch { return []; } })
    .map((f) => { try { return fs.lstatSync(f).isFile() ? fs.readFileSync(f, 'utf8').slice(0, 200000) : ''; } catch { return ''; } }).join('\n\n');
}

// Random issues are only worth the wait when the project's own tests can check them here. When they cannot, another issue takes this one's place.
const tried = () => new Set([...jobs.values()].flatMap((j) => [`${j.repo}#${j.number}`, ...(j.skipped || [])]));
async function run(j) {
  const before = []; j.skipped = [];
  while (await work(j, before) === 'roll') {
    const why = j.log.at(-1); j.skipped.push(`${j.repo}#${j.number}`); fs.rmSync(dirOf(j), { recursive: true, force: true });
    if (j.skipped.length > 4) throw new Error('Five random issues in a row had tests that do not run on this Mac. Roll again.');
    abort.signal.throwIfAborted();
    const i = await github.randomIssue({ where: 'public', skip: (x) => tried().has(`${x.repo}#${x.number}`) });
    before.push({ ...why, text: `Skipped ${j.repo}#${j.number}. ${why.text}` });
    Object.assign(j, { repo: i.repo, number: i.number, title: i.title, url: '', baseline: '', needs: '' }); save(j);
  }
}
async function work(j, before = []) {
  const dir = dirOf(j), repo = path.join(dir, 'repo'), signal = abort.signal;
  const log = (kind, text) => { j.log.push({ t: Date.now(), kind, text, ...(j.stage && { stage: j.stage }) }); save(j); };
  const stage = (name) => { j.stage = name; save(j); }; // the app colours each step by this
  Object.assign(j, { status: 'running', started: Date.now(), stage: '', log: [...before], needs: '', error: '', warning: '', held: '', auto: false }); save(j);
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  // Test tools look for a package.json in the folders above. Without this one they reach the home folder, which is closed to them.
  fs.writeFileSync(path.join(dir, 'package.json'), '{"private":true}\n');
  log('note', `Getting ${j.repo} and issue #${j.number}`);
  const issue = await github.getIssue(j.repo, j.number, signal);
  const info = await github.repoInfo(j.repo); j.foreign = !info.canPush;
  Object.assign(j, { title: issue.title, url: issue.url, base: await github.clone(j.repo, repo, signal) });

  j.noAI = refusesAI(rulesOf(repo));
  if (j.foreign && j.noAI) log('note', 'This project says it does not accept AI-written changes, so Patchling will not open a pull request there.');
  const found = detect(repo), conf = settings.repos[j.repo] || {};
  const setups = conf.setup !== undefined ? [conf.setup].filter(Boolean) : found.setups, test = conf.test ?? found.test;
  j.check = conf.test === undefined ? found.check : 'test'; // a command the person set themselves counts as tests
  if (found.needs && conf.setup === undefined) {
    j.needs = `Install ${found.needs}${INSTALL[found.needs] ? `: run "${INSTALL[found.needs]}" in Terminal` : ''}. Without it, nothing can check this project's fixes.`; log('error', j.needs);
    setups.length = 0;
  }
  // Keep whatever setup or a build produced out of the diff. Says whether files of the project itself were changed by it.
  const tidy = async () => {
    const touched = (await github.git(repo, ['diff', '--name-only'])).trim(); await github.git(repo, ['checkout', '-q', '--', '.']);
    const extra = (await github.git(repo, ['ls-files', '-o', '--directory', '--exclude-standard'])).split('\n').filter(Boolean);
    if (extra.length) fs.appendFileSync(path.join(repo, '.git/info/exclude'), '\n' + extra.map((f) => '/' + f).join('\n') + '\n');
    return !!touched;
  };
  for (const [n, setup] of setups.entries()) {
    log('tool', `setup: ${setup}`);
    const r = await runSandboxed(dir, setup, { timeout: 900000, network: true, signal }), minor = conf.setup === undefined && found.minors?.[n], said = r.code && minor ? pipSaid(r.out, minor) : null;
    signal.throwIfAborted(); // stopped by the person, which says nothing about the project
    // Too new a Python for one of its packages: go straight to one that is not, or say which one is missing.
    if (said?.newest) {
      const next = found.older(said.newest); setups.length = found.minors.length = n + 1;
      if (next) { setups.push(next.setup); found.minors.push(next.minor); } else j.needs = `This project needs Python 3.${said.newest}, because ${said.why} To add it, run "brew install python@3.${said.newest}" in Terminal.`;
    }
    const more = r.code && n < setups.length - 1 && !r.timedOut, then = more ? (said?.newest ? `trying Python 3.${found.minors[n + 1]}` : 'trying another way') : 'continuing without it';
    log(r.code ? 'error' : 'result', r.code ? `Setup failed, ${then}.${r.timedOut ? ' It took too long.' : said?.why ? ` ${said.why}` : ''}\n${clip(r.out.split('\n').filter((l) => !/^ERROR: Ignored the following/.test(l)).join('\n'), 2000)}` : 'Setup done');
    if (r.code && !more && j.needs) log('note', j.needs);
    if (!more) break;
  }
  if (setups.length) await tidy();
  const testCommand = found.needs && j.needs ? '' : test, what = j.check === 'build' ? 'Build' : 'Tests', LONG = 60000;
  const files = (await github.git(repo, ['ls-files'])).split('\n').filter(Boolean), testFiles = files.filter((f) => TEST.test(f));
  // Which command checks a change to this file: only its own tests where that is possible.
  const testsFor = (file, name) => {
    if (!testCommand || j.check === 'build' || conf.test !== undefined) return { command: testCommand };
    const list = related(repo, testFiles, file, name), command = commandFor(repo, list, testCommand);
    if (command) return { command, files: list, each: list.length > 1 ? list.map((f) => ({ command: commandFor(repo, [f], testCommand), files: [f] })) : [] };
    return { command: commandFor(repo, smallest(repo, testFiles), testCommand) ? '' : testCommand }; // no test covers it, or only the whole suite can be run
  };
  // Runs a command on the untouched code. Setup problems that show up here are put right once.
  const known0 = new Map();
  const before0 = async (command, timeout = LONG) => {
    if (known0.has(command)) return known0.get(command);
    log('tool', `check: ${command}`); const t0 = Date.now();
    let r = await runSandboxed(dir, command, { timeout, signal }), used = command;
    signal.throwIfAborted(); const more = r.code && conf.setup === undefined && conf.test === undefined ? found.extras(r.out) : '';
    if (more) { log('tool', `setup: ${more}`); await runSandboxed(dir, more, { timeout: 900000, network: true, signal }); await tidy(); r = await runSandboxed(dir, command, { timeout, signal }); }
    // A package the project uses without listing it. One is reported at a time, so this goes round a few times.
    const got = new Set(); for (let c; r.code && !r.timedOut && got.size < 4 && conf.setup === undefined && conf.test === undefined && (c = absent(r.out, repo)) && !got.has(c);) {
      got.add(c); log('tool', `setup: ${c}`); const i = await runSandboxed(dir, c, { timeout: 300000, network: true, signal }); await tidy(); if (i.code) { log('note', 'That package could not be installed.'); break; } r = await runSandboxed(dir, command, { timeout, signal });
    }
    for (const other of j.check === 'build' && conf.test === undefined && r.code ? found.others : []) {
      const o = await runSandboxed(dir, other, { timeout, signal }); if (o.code) continue;
      log('note', `"${command}" does not work here, so "${other}" is the check.`); used = other; r = o; break;
    }
    signal.throwIfAborted(); const state = r.code === 0 ? 'passed' : 'failed';
    log(r.code ? 'error' : 'result', `${what} before any change: ${state}${r.timedOut ? ', they take too long' : ''} (${Math.max(1, Math.round((Date.now() - t0) / 1000))} s)${r.code ? '\n' + clip(r.out, 1500) : ''}`);
    if (r.code === 127 || r.timedOut) used = '';
    if (j.check === 'build' && await tidy()) { used = ''; log('note', 'Building changes files that belong to the project, so the build is not used as a check.'); }
    const res = { command: used, state: used ? state : '' }; known0.set(command, res); return res;
  };
  // For a random issue, one or two small test files show in seconds whether tests run on this Mac at all.
  if (j.online) {
    const quick = j.check === 'test' ? smallest(repo, testFiles).map((f) => commandFor(repo, [f], testCommand)).filter(Boolean) : [];
    let ok = false; for (const c of quick.length ? quick : j.check === 'test' && testCommand ? [testCommand] : []) if ((await before0(c, quick.length ? 30000 : LONG)).state === 'passed') { ok = true; j.needs = ''; break; }
    if (!ok) { log('note', j.needs || (testCommand && j.check === 'test' ? 'Its tests do not run on this Mac, so they cannot check a fix.' : 'It has no tests that run here.')); return 'roll'; }
  }
  const changed = async () => { await github.git(repo, ['add', '-A']); return (await github.git(repo, ['diff', '--cached', '--name-only'])).trim(); };
  // Lets the confirm stage run the new tests against the old code: they should fail there.
  const proves = async (command) => {
    const names = (await changed()).split('\n').filter(Boolean), isTest = (f) => TEST.test(f), code = names.filter((f) => !isTest(f));
    if (j.check === 'build' || !command || !code.length || !names.some(isTest)) return false;
    const tree = (await github.git(repo, ['write-tree'])).trim(), old = new Set((await github.git(repo, ['ls-tree', '-r', '--name-only', 'HEAD'])).split('\n'));
    try {
      for (const f of code) if (old.has(f)) await github.git(repo, ['checkout', '-q', 'HEAD', '--', f]); else fs.rmSync(path.join(repo, f), { force: true });
      const t = await runSandboxed(dir, command, { timeout: LONG, signal });
      return t.code !== 0 && !t.timedOut;
    } finally { await github.git(repo, ['read-tree', '--reset', '-u', tree]); }
  };
  await refreshHistory(); // merged fixes since last time become lessons
  const known = await library.lookup(issue).catch(() => '');
  if (known) log('note', 'Similar problems solved before:\n' + known);
  issue.body = (issue.body || '') + await inWords(`${issue.body || ''}\n${issue.comments || ''}`, { repo, tmp: path.join(dir, 'tmp'), signal, log, gate });
  const aids = createAids({ repo, tmp: path.join(dir, 'tmp'), files, issue, open: info.open, signal, log }); let res;
  try { await aids.first(); res = await solve({ dir, issue, aids, files, project: aboutProject(repo), anyway: !!j.anyway, known, testCommand, testsFor, before: before0, commandFor: (list) => commandFor(repo, list, testCommand), check: j.check, proves, stage,
    reset: async () => { await github.git(repo, ['reset', '-q', '--hard', 'HEAD']); await github.git(repo, ['clean', '-fdq']); },
    save: async () => { await changed(); return (await github.git(repo, ['write-tree'])).trim(); },
    // Puts an earlier change on top of what is there now. False when the two touch the same lines.
    combine: async (patch) => {
      const f = path.join(dir, 'earlier.patch'); fs.writeFileSync(f, patch.endsWith('\n') ? patch : `${patch}\n`);
      try { await github.git(repo, ['apply', '--check', f]); await github.git(repo, ['apply', f]); return true; } catch { return false; } finally { fs.rmSync(f, { force: true }); }
    },
    restore: async (tree) => { await github.git(repo, ['reset', '-q', '--hard', 'HEAD']); await github.git(repo, ['clean', '-fdq']); await github.git(repo, ['read-tree', '--reset', '-u', tree]); },
    diff: async () => { await changed(); return github.git(repo, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color']); },
    signal, log, gate, paused: () => worker.paused, changed, warn: (cmd) => { j.warning = `The model tried to reach private files, probably because the issue text told it to. It was blocked. Command: ${cmd.slice(0, 200)}`; save(j); } }); } finally { aids.end(); }
  const names = await changed();
  Object.assign(j, { prTitle: res.title, problem: res.problem, changes: res.changes, summary: res.summary, tests: res.tests, confirmed: res.confirmed || '', testCommand: res.command || testCommand, baseline: res.baseline || '', whole: res.whole || '', files: names.split('\n').filter(Boolean), finished: Date.now() });
  if (!res.fixed) { j.status = 'gave_up'; j.outOfScope = !!res.outOfScope; save(j); fs.rmSync(dir, { recursive: true, force: true }); return; }
  j.diff = await github.git(repo, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color']);
  // Publishing uses exactly this tree, so what was reviewed is what gets pushed.
  j.tree = (await github.git(repo, ['write-tree'])).trim();
  j.status = 'review'; j.blocked = blockReason(j); save(j);
  if ((j.random ? settings.autoRandom || (settings.autoPR && !j.foreign) : settings.autoPR) && !signal.aborted) {
    j.held = holdReason(j); save(j);
    if (!j.held) { j.auto = true; await publish(j.id).catch(() => { j.auto = false; save(j); }); } // on failure it waits for review with the error shown
  }
}

async function loop() {
  for (;;) {
    await sleep(1000);
    const j = [...jobs.values()].filter((x) => x.status === 'queued').sort((a, b) => a.created - b.created)[0];
    if (bench.running) { worker.waiting = 'The benchmark is running'; continue; }
    if (!j) { worker.waiting = worker.paused ? 'Paused' : ''; continue; }
    abort = new AbortController(); worker.current = j.id;
    // -s keeps the Mac awake only while plugged in, so a job never drains the battery.
    const awake = spawn('/usr/bin/caffeinate', ['-s', '-w', String(process.pid)], { stdio: 'ignore' }).on('error', () => {});
    const began = awakeMs();
    try { await gate(); await run(j); } catch (e) {
      if (jobs.has(j.id)) {
        Object.assign(j, { status: abort.signal.aborted ? 'stopped' : 'failed', error: abort.signal.aborted ? '' : e.message, finished: Date.now() });
        save(j);
      }
      fs.rmSync(dirOf(j), { recursive: true, force: true });
    }
    awake.kill();
    if (jobs.has(j.id)) { j.workedMs = awakeMs() - began; save(j); }
    worker.current = null;
  }
}

export function stop(id) {
  const j = jobs.get(id);
  if (worker.current === id) { abort.abort(); unload(); } else if (j?.status === 'queued') { j.status = 'stopped'; save(j); }
}
const CLOSED = ['done', 'discarded'];
function idle(id) {
  const j = jobs.get(id);
  if (!j || ['running', 'publishing'].includes(j.status) || worker.current === id) throw new Error('Stop it first.');
  return j;
}
// Discarding moves a fix to the history: the working files go, the change and its log stay.
export function discard(id) {
  const j = idle(id);
  if (CLOSED.includes(j.status)) return;
  Object.assign(j, { outcome: j.status, status: 'discarded', closed: Date.now() }); save(j);
  fs.rmSync(dirOf(j), { recursive: true, force: true });
}
export function remove(id) {
  const j = idle(id);
  jobs.delete(id); fs.rmSync(dirOf(j), { recursive: true, force: true }); fs.rmSync(path.join(JOBS, id + '.json'), { force: true });
}
export const clearHistory = () => [...jobs.values()].filter((j) => CLOSED.includes(j.status)).forEach((j) => remove(j.id));
// Ask GitHub how pull requests ended. Merged is final; the rest can still change.
export async function refreshHistory() {
  const open = [...jobs.values()].filter((j) => j.status === 'done' && j.pr && j.prState !== 'merged').sort((a, b) => b.created - a.created).slice(0, 20);
  await Promise.all(open.map(async (j) => { try { const s = await github.prState(j.pr); if (s !== j.prState && jobs.has(j.id)) { j.prState = s; save(j); if (s === 'merged') library.learn(j); } } catch {} }));
}
// Sharing is always one fix at a time, after the person has seen the exact text, and only from public repos.
export async function sharePreview(id) {
  const j = jobs.get(id), entry = j?.prState === 'merged' && library.entryFrom(j);
  if (!entry) throw new Error('Only merged fixes with a clear cause and solution can be shared.');
  if (j.shared) throw new Error('You already shared this one.');
  if (!(await github.isPublic(j.repo))) throw new Error('This fix is from a private repository, so it stays on your Mac.');
  return { entry, repo: library.SHARED_REPO };
}
export async function share(id) {
  const { entry, repo } = await sharePreview(id), j = jobs.get(id);
  j.shared = await github.newIssue(repo, `Solution: ${entry.signs}`.slice(0, 120), 'Shared from Patchling.\n\n```json\n' + JSON.stringify(entry, null, 2).replace(/`/g, "'") + '\n```\n'); save(j);
}
// Picks something not tried before, so pressing it again finds something new.
export async function random({ repo, where }) {
  const seen = tried();
  const i = await github.randomIssue({ repo, where, skip: (x) => seen.has(`${x.repo}#${x.number}`) });
  return enqueue(i.repo, i.number, i.title, { random: true, online: where === 'public' });
}
export async function publish(id, title) {
  const j = jobs.get(id);
  if (j?.status !== 'review') throw new Error('Nothing to publish.');
  if (blockReason(j)) throw new Error(`Patchling will not open this pull request because ${blockReason(j)}.`);
  const repo = path.join(dirOf(j), 'repo');
  j.status = 'publishing'; j.error = ''; save(j);
  try {
    if (await github.stillStaged(repo)) {
      await github.git(repo, ['read-tree', j.tree]);
      j.prTitle = (title || j.prTitle).slice(0, 200);
    }
    const body = prBody(j);
    j.pr = await github.openDraftPR(j.repo, repo, { base: j.base, branch: `patchling/issue-${j.number}-${j.id}`, title: quiet(j.prTitle).split('\n')[0], body, issue: j.number, fork: j.foreign });
    Object.assign(j, { status: 'done', prState: 'open', closed: Date.now() }); save(j); fs.rmSync(dirOf(j), { recursive: true, force: true });
  } catch (e) { j.status = 'review'; j.error = e.message; save(j); throw e; }
}

// Watched repos: pick up issues carrying the label. Only people with triage rights can add labels.
async function watchLoop() {
  for (;;) {
    for (const [repo, c] of Object.entries(settings.repos)) {
      if (!c.watch) continue;
      try {
        for (const i of await github.listIssues(repo, settings.label))
          if (![...jobs.values()].some((j) => j.repo === repo && j.number === i.number)) enqueue(repo, i.number, i.title);
        worker.watchError = '';
      } catch (e) { worker.watchError = e.message; }
    }
    await sleep(settings.watchMinutes * 60000);
  }
}
export function startWorkers() { loop(); watchLoop(); }
