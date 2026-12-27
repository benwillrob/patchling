import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { awakeMs } from './awake.js';
import { JOBS, WORK, settings, readJSON, writeJSON } from './config.js';
import * as github from './github.js';
import { solve } from './agent.js';
import { unload } from './model.js';
import { runSandboxed } from './sandbox.js';
import { exec } from './exec.js';
import { clip } from './tools.js';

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

export function detect(repo) {
  const has = (f) => fs.existsSync(path.join(repo, f));
  const out = { setup: '', test: '' };
  if (has('package.json')) {
    const p = readJSON(path.join(repo, 'package.json'), {});
    const deps = Object.keys({ ...p.dependencies, ...p.devDependencies }).length;
    if (deps) out.setup = has('pnpm-lock.yaml') ? 'pnpm install --frozen-lockfile' : has('yarn.lock') ? 'yarn install --frozen-lockfile' : has('package-lock.json') ? 'npm ci --no-audit --no-fund' : 'npm install --no-audit --no-fund --no-package-lock';
    if (p.scripts?.test && !p.scripts.test.includes('no test specified')) out.test = 'npm test --silent';
  } else if (has('Cargo.toml')) { out.setup = 'cargo fetch'; out.test = 'cargo test --offline -q'; }
  else if (has('go.mod')) { out.setup = 'go mod download'; out.test = 'go test ./...'; }
  else if (has('pyproject.toml') || has('requirements.txt') || has('setup.py')) {
    out.setup = `python3 -m venv .venv && .venv/bin/pip install -q pytest ${has('requirements.txt') ? '-r requirements.txt' : '-e .'}`;
    out.test = '.venv/bin/python -m pytest -q';
  } else if (has('Package.swift')) out.test = 'swift test --disable-sandbox';
  return out;
}

export function enqueue(repo, number, title) {
  const old = [...jobs.values()].find((j) => j.repo === repo && j.number === number && ['queued', 'running', 'review', 'publishing'].includes(j.status));
  if (old) return old;
  const j = { id: crypto.randomUUID().slice(0, 8), repo, number, title, status: 'queued', created: Date.now(), log: [] };
  jobs.set(j.id, j); save(j); return j;
}

const sysctl = (n) => { try { return +execFileSync('/usr/sbin/sysctl', ['-n', n], { encoding: 'utf8' }); } catch { return 0; } };
const onBattery = () => { try { return execFileSync('/usr/bin/pmset', ['-g', 'batt'], { encoding: 'utf8' }).includes('Battery Power'); } catch { return false; } };

// Runs before every model step: gives memory back while paused, on battery, or when macOS is short of it.
async function gate() {
  for (;;) {
    if (abort?.signal.aborted) throw new Error('stopped');
    const why = worker.paused ? 'Paused' : settings.pluggedInOnly && onBattery() ? 'Waiting for power' : sysctl('kern.memorystatus_vm_pressure_level') >= 4 ? 'Waiting: your Mac is low on memory' : '';
    worker.waiting = why;
    if (!why) return;
    unload(); await sleep(3000);
  }
}
export function setPaused(p) { worker.paused = p; if (p) unload(); }

async function run(j) {
  const dir = dirOf(j), repo = path.join(dir, 'repo'), signal = abort.signal;
  const log = (kind, text) => { j.log.push({ t: Date.now(), kind, text }); save(j); };
  Object.assign(j, { status: 'running', started: Date.now(), log: [], error: '', warning: '' }); save(j);
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  log('note', `Getting ${j.repo} and issue #${j.number}`);
  const issue = await github.getIssue(j.repo, j.number, signal);
  Object.assign(j, { title: issue.title, url: issue.url, base: await github.clone(j.repo, repo, signal) });

  const found = detect(repo), conf = settings.repos[j.repo] || {};
  const setup = conf.setup ?? found.setup, test = conf.test ?? found.test;
  if (setup) {
    log('tool', `setup: ${setup}`);
    const r = await runSandboxed(dir, setup, { timeout: 900000, network: true, signal });
    log(r.code ? 'error' : 'result', r.code ? `Setup failed, continuing without it.\n${clip(r.out, 2000)}` : 'Setup done');
    // Keep whatever setup produced out of the diff.
    await github.git(repo, ['checkout', '-q', '--', '.']);
    const extra = (await github.git(repo, ['ls-files', '-o', '--directory', '--exclude-standard'])).split('\n').filter(Boolean);
    fs.appendFileSync(path.join(repo, '.git/info/exclude'), '\n' + extra.map((f) => '/' + f).join('\n') + '\n');
  }
  let testCommand = test;
  if (test) {
    const r = await runSandboxed(dir, test, { timeout: 300000, signal });
    j.baseline = r.code === 0 ? 'passed' : 'failed';
    log(r.code ? 'error' : 'result', `Tests before any change: ${j.baseline}${r.code ? '\n' + clip(r.out, 1500) : ''}`);
    if (r.code === 127) testCommand = '';
  }
  const changed = async () => { await github.git(repo, ['add', '-A']); return (await github.git(repo, ['diff', '--cached', '--name-only'])).trim(); };
  const files = fs.readdirSync(repo).filter((f) => f !== '.git').slice(0, 60).join('\n');
  const res = await solve({ dir, issue, files, testCommand, signal, log, gate, paused: () => worker.paused, changed, warn: (cmd) => { j.warning = `The model tried to reach private files, probably because the issue text told it to. It was blocked. Command: ${cmd.slice(0, 200)}`; save(j); } });
  const names = await changed();
  Object.assign(j, { prTitle: res.title, summary: res.summary, tests: res.tests, files: names.split('\n').filter(Boolean), finished: Date.now() });
  if (!res.fixed) { j.status = 'gave_up'; save(j); fs.rmSync(dir, { recursive: true, force: true }); return; }
  j.diff = await github.git(repo, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color']);
  // Publishing uses exactly this tree, so what was reviewed is what gets pushed.
  j.tree = (await github.git(repo, ['write-tree'])).trim();
  j.status = 'review'; save(j);
}

async function loop() {
  for (;;) {
    await sleep(1000);
    const j = [...jobs.values()].filter((x) => x.status === 'queued').sort((a, b) => a.created - b.created)[0];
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
  await Promise.all(open.map(async (j) => { try { const s = await github.prState(j.pr); if (s !== j.prState && jobs.has(j.id)) { j.prState = s; save(j); } } catch {} }));
}
export async function publish(id, title) {
  const j = jobs.get(id);
  if (j?.status !== 'review') throw new Error('Nothing to publish.');
  const repo = path.join(dirOf(j), 'repo');
  j.status = 'publishing'; j.error = ''; save(j);
  try {
    if (await github.stillStaged(repo)) {
      await github.git(repo, ['read-tree', j.tree]);
      j.prTitle = (title || j.prTitle).slice(0, 200);
    }
    const tests = { passed: 'The test command passed on this change.', failed: '**The test command fails on this change.**', none: 'No tests were run.', 'not run': 'No tests were run.' }[j.tests];
    const body = `Fixes #${j.number}\n\n${j.summary}\n\n${tests}\n\n_Written by a local model with Patchling. Please review before merging._`;
    j.pr = await github.openDraftPR(j.repo, repo, { base: j.base, branch: `patchling/issue-${j.number}-${j.id}`, title: j.prTitle, body, issue: j.number });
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
