import path from 'node:path';
import { HOME, readJSON, writeJSON } from './config.js';
import { chat, stats, unload } from './model.js';
import { freeGB } from './memory.js';
import { forced, guessesOf, measuredHelper } from './helpers.js';

// A short, optional test that really runs each model: how fast it reads and writes, how much
// memory it takes, and how many of three small bugs it can find. One model at a time.
const file = path.join(HOME, 'benchmarks.json');
const saved = readJSON(file, {});
export const result = (id) => saved[id] || null;
export function keep(id, r) { saved[id] = { ...r, at: Date.now() }; try { writeJSON(file, saved); } catch {} }
export const bench = { running: false, name: '', index: 0, total: 0, note: '' };

const TOOL = [{ type: 'function', function: { name: 'answer', description: 'Report the line with the bug.', parameters: { type: 'object', required: ['line', 'reason'], properties: { line: { type: 'integer', description: 'Line number of the bug' }, reason: { type: 'string', description: 'Why, in one sentence' } } } } }];
const number = (code) => code.trim().split('\n').map((l, i) => `${i + 1}\t${l}`).join('\n');
export const BUGS = [
  { report: 'Removing a name that is not in the list deletes the last name.', line: 3, code: `function removeName(names, name) {
  const i = names.indexOf(name);
  names.splice(i, 1);
  return names;
}` },
  { report: 'The average is wrong for every list except lists of one number.', line: 5, code: `function average(numbers) {
  if (!numbers.length) return 0;
  let sum = 0;
  for (const n of numbers) sum += n;
  return sum / (numbers.length + 1);
}` },
  { report: 'Tags from one note show up on other notes.', line: 1, code: `def add_note(notes, title, tags=[]):
    note = {"title": title}
    tags.append("all")
    note["tags"] = tags
    notes.append(note)
    return note` , also: [3, 4] },
];
export function found(message, bug) {
  try { const a = JSON.parse(message.tool_calls[0].function.arguments); return message.tool_calls[0].function.name === 'answer' && [bug.line, ...(bug.also || [])].includes(+a.line); } catch { return false; }
}

let stop = null;
export function cancelBench() { stop?.abort(); }
export function startBench(models, { busy, work = one, keeps = keep }) {
  if (bench.running) throw new Error('The benchmark is already running.');
  if (busy()) throw new Error('Wait for the current fix to finish, or stop it, then run the benchmark.');
  if (!models.length) throw new Error('No installed model fits your memory limit.');
  stop = new AbortController(); const { signal } = stop;
  Object.assign(bench, { running: true, name: '', index: 0, total: models.length, note: '' });
  return (async () => {
    for (const m of models) {
      if (signal.aborted) break;
      Object.assign(bench, { name: m.name, index: bench.index + 1 });
      let r; try { r = await work(m, signal); } catch (e) { if (signal.aborted) break; r = { error: e.message }; }
      keeps(m.id, r);
      unload();
    }
    bench.note = signal.aborted ? 'Stopped. Finished results were kept.' : '';
  })().finally(() => { unload(); Object.assign(bench, { running: false, name: '' }); stop = null; });
}

async function one(m, signal) {
  unload(); await new Promise((r) => setTimeout(r, 1500)); // let the last model's memory go back first
  if (freeGB() < m.needsGB) throw new Error('Not enough free memory just now. Close some apps and try again.');
  const go = (messages, o = {}) => chat(messages, o.tools || [], { signal, model: m.id, think: false, maxTokens: o.max || 1 });
  const { read, write, peakGB: first } = await speed(go); let bugs = 0, peakGB = first;
  for (const bug of BUGS) {
    const r = await go([{ role: 'system', content: 'You find bugs. Call answer with the line number of the bug.' }, { role: 'user', content: `Report: ${bug.report}\n\n${number(bug.code)}` }], { tools: TOOL, max: 400 });
    if (found(r.message, bug)) bugs++; peakGB = Math.max(peakGB, r.peakGB);
  }
  return { read, write, bugs, of: BUGS.length, peakGB };
}
// Tokens per second, reading and writing. `go` sends messages to the model.
export async function speed(go) {
  await go([{ role: 'user', content: 'Hi' }]); // loading is not part of the timing
  // Different text each time, so no part of it can be reused from memory.
  const words = Array.from({ length: 1100 }, (_, i) => `${Math.random().toString(36).slice(2, 6)} ${i}`).join(' ');
  const a = await go([{ role: 'user', content: `${words}\nReply with OK.` }]);
  const read = (a.usage.prompt_tokens - (a.usage.prompt_tokens_details?.cached_tokens ?? 0)) / a.seconds;
  const b = await go([{ role: 'user', content: 'Explain in about 150 words how a binary search works.' }], { max: 160 });
  return { read, write: b.usage.completion_tokens / Math.max(0.1, b.seconds - b.usage.prompt_tokens / read), peakGB: Math.max(a.peakGB, b.peakGB) };
}
// The same, for a model and its helper.
export const startHelperBench = (m, { busy }) => startBench([m], { busy, keeps: (id, r) => measuredHelper(id, r.error ? { problem: r.error } : r), work: (m, signal) => {
  if (freeGB() + stats.memoryGB < m.needsGB) throw new Error('Not enough free memory just now. Close some apps and try again.');
  return withHelper((messages, o = {}) => chat(messages, [], { signal, model: m.id, think: false, maxTokens: o.max || 1, temperature: 0 }), async () => { unload(); await new Promise((r) => setTimeout(r, 1500)); if (signal.aborted) throw new Error('stopped'); }, guessesOf(m.id));
} });
// How fast a model writes with and without its helper. The run without comes twice, before and after, because a Mac gets slower as it warms up.
// `guesses` are the numbers of words to guess at once that are tried. Code counts double, because that is what these apps write most.
export async function withHelper(go, next, guesses = [0]) {
  const runs = [{ on: false }, ...guesses.map((n) => ({ on: true, n })), { on: false }], TASKS = [[2, 'Write a JavaScript function that reads CSV text with quoted fields and returns rows. Only the code.'], [1, 'Explain in about 150 words how a binary search works.']]; let best = null; const off = [];
  try { for (const [i, { on, n = 0 }] of runs.entries()) {
    await next(i + 1, runs.length, on); Object.assign(forced, { to: on ? 'on' : 'off', guesses: n });
    try {
      await go([{ role: 'user', content: 'Hi' }]); let words = 0, seconds = 0;
      for (const [counts, content] of TASKS) {
        const r = await go([{ role: 'user', content }]), b = await go([{ role: 'user', content }], { max: 220 }); words += counts * b.usage.completion_tokens; seconds += counts * Math.max(0.1, b.seconds - (b.usage.prompt_tokens_details?.cached_tokens ? 0 : r.seconds));
      }
      const speed = words / seconds; if (!on) off.push(speed); else if (!best || speed > best.speed) best = { speed, n };
    } catch (e) { if (!on || !best) throw e; } // it works with fewer guesses, so that is what it gets
  } } finally { Object.assign(forced, { to: '', guesses: 0 }); }
  return { without: (off[0] + off[1]) / 2, with: best.speed, ...(best.n && { guesses: best.n }) };
}
