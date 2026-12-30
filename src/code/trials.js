import fs from 'node:fs';
import path from 'node:path';
import { HOME, settings } from '../config.js';
import { chat, stats, unload } from '../model.js';
import { freeGB } from '../memory.js';
import { keep, speed, withHelper } from '../bench.js';
import { guessesOf, measuredHelper } from '../helpers.js';
import { stopSetup } from '../setup.js';
import { runIn } from '../sandbox.js';
import { chats, testing, trial } from './chat.js';
import { trySeeing } from './eyes.js';
import { BEFORE, QUESTIONS, right, TASKS } from './exam.js';

// Tests the installed models on this very Mac, one at a time and only when asked. Coding models work on small projects
// with the same tools and rules as in a chat, and a check they never see decides. Vision models answer questions about pictures.

export const trials = { running: false, kind: '', id: '', name: '', index: 0, total: 0, task: '', at: 0, of: 0, note: '' };
export const LIMIT = { code: 5 * 60000, vision: 2 * 60000 }; // for one task or picture. Slower than that is no use to anyone
const DIR = path.join(HOME, 'trial'), PICTURES = path.join(import.meta.dirname, 'pictures'), pause = (ms) => new Promise((r) => setTimeout(r, ms));
let stop = null;
export const stopTrials = () => stop?.abort();
export const keyOf = (kind, id) => (kind === 'vision' ? `eyes:${id}` : id);

export function startTrials(kind, models) {
  if (trials.running) throw new Error('A test is already running.');
  if ([...chats.values()].some((c) => c.live.busy)) throw new Error('A chat is still working or waiting for your answer. Finish or stop it first.');
  if (!models.length) throw new Error('There is no model to test that fits your memory limit.');
  stop = new AbortController(); const { signal } = stop, had = stats.context, work = { vision: looking, helper: helping }[kind] || coding; testing.on = true;
  Object.assign(trials, { running: true, kind, id: '', name: '', index: 0, total: models.length, task: 'Getting ready', at: 0, of: 0, note: '' });
  return (async () => {
    await stopSetup();
    for (const m of models) {
      Object.assign(trials, { id: m.id, name: m.name, index: trials.index + 1, task: 'Loading', at: 0, of: 0 }); unload(); stats.context = null; await pause(1500); // the memory of the last one has to come back first
      let r; try { if (freeGB() < m.needsGB) throw new Error('Not enough free memory just now. Close some apps and test it again.'); r = await work(m, signal); } catch (e) { if (signal.aborted) break; r = { problem: e.message }; }
      if (signal.aborted) break; if (kind === 'helper') measuredHelper(m.id, r); else keep(keyOf(kind, m.id), r);
    }
    trials.note = signal.aborted ? 'Stopped. Finished results were kept.' : '';
  })().finally(() => { unload(); stats.context = had; testing.on = false; stop = null; Object.assign(trials, { running: false, id: '', name: '', task: '' }); fs.rmSync(DIR, { recursive: true, force: true }); });
}
// Goes through the parts of a test, each within its time, and adds up. `one` says whether a part went well.
async function through(list, limit, signal, one) {
  const missed = []; let took = 0, peakGB = 0;
  for (const [i, x] of list.entries()) {
    Object.assign(trials, { task: x.name, at: i + 1, of: list.length }); const late = AbortSignal.timeout(limit), began = performance.now();
    let ok = false; try { ok = await one(x, AbortSignal.any([signal, late])); } catch (e) { if (!signal.aborted && !late.aborted && !i && !stats.peakGB) throw e; } // it did not even load
    if (signal.aborted) throw new Error('stopped'); if (!ok || late.aborted) missed.push(x.name + (late.aborted ? ' (too slow)' : ''));
    took += performance.now() - began; peakGB = Math.max(peakGB, stats.peakGB);
  }
  return { done: list.length - missed.length, of: list.length, missed, seconds: took / 1000 / list.length, peakGB };
}
async function coding(m, signal) {
  const fast = await speed((messages, o = {}) => chat(messages, o.tools || [], { signal, model: m.id, think: false, maxTokens: o.max || 1 }));
  const r = await through(TASKS, LIMIT.code, signal, async (t, s) => {
    const dir = path.join(DIR, 'project'); fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); for (const [f, text] of Object.entries(t.files)) fs.writeFileSync(path.join(dir, f), text);
    await trial(dir, t.ask, m.id, s); return passes(dir, t, s);
  });
  return { read: fast.read, write: fast.write, ...r, peakGB: Math.max(r.peakGB, fast.peakGB) };
}
// Whether a helper makes its model quicker on this Mac.
const helping = (m, signal) => withHelper((messages, o = {}) => chat(messages, [], { signal, model: m.id, think: false, maxTokens: o.max || 1, temperature: 0 }), async (n, of, on) => { Object.assign(trials, { task: on ? 'With its helper' : 'Without its helper', at: n, of }); unload(); stats.context = null; await pause(1500); if (signal.aborted) throw new Error('stopped'); }, guessesOf(m.id));
// The check runs in the sandbox as well, because it runs code a model wrote.
export async function passes(dir, task, signal) {
  fs.mkdirSync(DIR, { recursive: true }); const tmp = fs.mkdtempSync(path.join(DIR, 'check-')); fs.writeFileSync(path.join(tmp, 'check.mjs'), BEFORE + task.check);
  return (await runIn(dir, tmp, `${JSON.stringify(process.execPath)} "$TMPDIR/check.mjs"`, { write: false, timeout: 20000, signal })).code === 0;
}
const looking = (m, signal) => trySeeing(m.id, (see) => through(QUESTIONS, LIMIT.vision, signal, async (q, s) => right(await see(fs.readFileSync(path.join(PICTURES, `${q.picture}.png`), 'base64'), q.ask, s), q)));
