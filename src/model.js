import http from 'node:http';
import { contextFor, weightsGB } from './memory.js';
import { diskArgs } from './ondisk.js';
import { createSampler, placement } from './usage.js';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { exec } from './exec.js';
import { afterAwake, awakeMs } from './awake.js';
import { settings, modelPath, HOME } from './config.js';
import { take, give, taken } from './turns.js';
import { cannotLoad, whyNot } from './broken.js';
import { isRemote, remoteChat } from './remote.js';
import { gatherer, tidy } from './labels.js';
import { forced, helperFor } from './helpers.js';

let stopReason = '', loaded = '', proc = null, port = 0, ready = null, idleTimer = null, busy = 0;
export const stats = { helping: null, state: 'unloaded', memoryGB: 0, peakGB: 0, capHits: 0, tokensPerSecond: 0, gpu: null, cpu: null, otherGPU: null, onGPU: null };
const noUsage = { gpu: null, cpu: null, otherGPU: null };

let stepPeak = 0;
const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// mlx_lm ships in its own Python; reuse that interpreter so we can set MLX's memory limits.
function interpreter() {
  const bin = execFileSync('/usr/bin/which', ['mlx_lm.server'], { encoding: 'utf8' }).trim();
  const line = fs.readFileSync(bin, 'utf8').split('\n')[0];
  if (!line.startsWith('#!') || !line.includes('python')) throw new Error('Could not find the Python used by mlx_lm.server');
  return line.slice(2).trim().split(' ')[0];
}

// Some models always think first, with no way to turn it off, and use up a short answer on it.
// Their chat format gets one more line, so that enable_thinking=false starts them past the thinking.
export function switchable(template) {
  if (!template || !/<\/?think>/.test(template) || /enable_thinking/.test(template) || !/add_generation_prompt/.test(template)) return '';
  const opens = /<think>\\n['"]\s*-?}}\s*{%-?\s*endif\s*-?%}\s*$/.test(template);
  return `${template}{%- if add_generation_prompt and enable_thinking is defined and not enable_thinking -%}{{- "${opens ? '' : '<think>'}\\n\\n</think>${keepsThinking(template) ? '' : '\\n\\n'}" -}}{%- endif -%}`;
}
// These formats write a message's "thinking" straight between the marks. What is sent back must match what
// the model saw, to the letter, or it has to read the whole conversation again at every step.
const keepsThinking = (template) => /["']<think>["']\s*\+\s*message\.thinking\s*\+\s*["']<\/think>["']/.test(template) && /preserve_thinking/.test(template);
export const asSeen = (messages) => messages.map((m) => (m.role !== 'assistant' ? m : { ...m, thinking: m.reasoning_content ?? '\n\n' }));
let sameText = false;
function templateOf(model) {
  try { return fs.readFileSync(path.join(model, 'chat_template.jinja'), 'utf8'); } catch {}
  try { const t = JSON.parse(fs.readFileSync(path.join(model, 'tokenizer_config.json'), 'utf8')).chat_template; return typeof t === 'string' ? t : ''; } catch { return ''; }
}

const alone = new Set(); // models whose helper did not load, so they run without it
// Patchling Code works out itself how long a conversation fits, because a chat needs all the room there is.
export const app = { name: 'Patchling', room: null, eyes: null };
const roomFor = (model) => app.room?.(model) || 0;

async function start(model) {
  const capGB = settings.memoryCapGB;
  const gguf = model.endsWith('.gguf') || /\/blobs\/sha256-/.test(model);
  if (!model || !fs.existsSync(gguf ? model : path.join(model, 'config.json'))) throw new Error('Model not found. Choose one in Models.');
  port = await freePort();
  stats.state = 'loading'; stats.peakGB = 0;
  const cap = capGB * 1e9;
  const boot = `
import sys, os, threading, time, mlx.core as mx
parent = os.getppid()
def orphaned():
    while os.getppid() == parent: time.sleep(2)
    os._exit(0)
threading.Thread(target=orphaned, daemon=True).start()
mx.set_memory_limit(${Math.round(cap * 0.9)})
mx.set_cache_limit(${3e8})
from mlx_lm.server import main
main()`;
  // Keep the previous log: after a crash it holds the reason.
  try { fs.renameSync(path.join(HOME, 'model.log'), path.join(HOME, 'model.previous.log')); } catch {}
  stopReason = '';
  const log = fs.openSync(path.join(HOME, 'model.log'), 'w');
  // GGUF models run in llama.cpp. Memory mapping is off so the usage we measure is the real figure.
  const context = roomFor(model) || contextFor(weightsGB(model), capGB, settings.maxContext); stats.context = gguf ? context : null; // llama.cpp fixes this when it loads
  const eyes = app.eyes?.(model); // what it needs to read pictures
  const template = gguf ? '' : switchable(templateOf(model));
  sameText = !!template && keepsThinking(template);
  const helper = gguf && (forced.to || !alone.has(model)) ? helperFor(model) : null;
  stats.helping = { model, running: !!helper, guessed: 0, right: 0 }; // so the app can show that a helper is at work, and how well
  const p = gguf ? spawn('/usr/bin/nice', ['-n', '10', 'llama-server', '-m', model, '--host', '127.0.0.1', '--port', String(port), '--offline', '--no-webui', '--jinja',
    '-c', String(context + 5000), '-np', '1', '-ngl', '999', '-fit', 'off', '-cram', '256', ...(diskArgs(model, !!helper) || ['-lm', 'none']), ...(eyes || ['--no-mmproj']), '-lv', '4', ...(helper?.args || [])], { stdio: ['ignore', log, log] })
    : spawn('/usr/bin/nice', ['-n', '10', interpreter(), '-c', boot, '--model', model, '--host', '127.0.0.1', '--port', String(port),
    '--allowed-origins', 'http://127.0.0.1', '--prompt-cache-size', '6', '--prompt-cache-bytes', '900000000', '--prefill-step-size', '256', ...(template ? ['--chat-template', template] : [])],
  { stdio: ['ignore', log, log], env: { ...process.env, HF_HUB_OFFLINE: '1' } });
  fs.closeSync(log);
  p.mappedGB = gguf && diskArgs(model) ? weightsGB(model) : 0; // macOS leaves a mapped file out of what a program uses
  proc = p;
  p.on('error', () => {});
  p.on('exit', () => { if (proc === p) { proc = null; ready = null; stats.state = 'unloaded'; stats.memoryGB = 0; stats.onGPU = null; stats.helping = null; give(); } });
  watch(p); watchUsage(p);
  for (let i = 0; i < 240; i++) {
    // It ended by itself, not because someone stopped it: the helper may be to blame, so try once without.
    if (proc !== p && helper && !proc && (p.exitCode !== null || (p.signalCode && p.signalCode !== 'SIGKILL'))) { if (forced.to) throw new Error('Its helper does not work with it here'); alone.add(model); return start(model); }
    if (proc !== p) throw new Error('The model stopped while loading. See ' + path.join(HOME, 'model.log'));
    if (await fetch(`http://127.0.0.1:${port}${gguf ? '/health' : '/v1/models'}`).then((r) => r.ok, () => false)) {
      stats.state = 'ready'; stats.onGPU = 100;
      if (gguf) try { stats.onGPU = placement(fs.readFileSync(path.join(HOME, 'model.log'), 'utf8')); } catch { stats.onGPU = null; }
      return;
    }
    await sleep(500);
  }
  unload(); throw new Error('The model took too long to load.');
}

async function watchUsage(p) {
  const sample = createSampler(p.pid);
  while (proc === p) {
    const u = await sample();
    if (proc === p) Object.assign(stats, stats.state === 'working' ? u || {} : noUsage);
    await sleep(3000);
  }
  if (!proc) Object.assign(stats, noUsage);
}
async function watch(p) {
  while (proc === p) {
    const capGB = settings.memoryCapGB; // read each time, so a change in the app applies at once
    const { stdout } = await exec('/usr/bin/footprint', [String(p.pid)], { timeout: 10000 });
    const m = stdout.match(/phys_footprint:\s*([\d.]+)\s*(KB|MB|GB)/);
    if (m && proc === p) {
      stats.memoryGB = +m[1] * { KB: 1e-6, MB: 1 / 1024, GB: 1 }[m[2]] + p.mappedGB;
      stats.peakGB = Math.max(stats.peakGB, stats.memoryGB); stepPeak = Math.max(stepPeak, stats.memoryGB);
      if (stats.memoryGB > capGB) { stats.capHits++; stopReason = `went over the ${capGB} GB memory limit`; unload(); return; }
    }
    await sleep(2000);
  }
}

export function unload() {
  clearTimeout(idleTimer);
  const p = proc; proc = null; ready = null; stats.state = 'unloaded'; stats.memoryGB = 0; stats.helping = null;
  p?.kill('SIGKILL'); give();
}

export async function chat(messages, tools, { signal, maxTokens = 3000, think = true, model = modelPath(), onDelta = null, choice = '', temperature = 0.6, seed } = {}) {
  // A model on a server takes no memory here, and answers more than one chat at once.
  if (isRemote(model)) {
    const t = awakeMs(), r = await remoteChat(messages, tools, { signal, maxTokens, think, model, onDelta, choice, temperature, seed }, gather), usage = r.usage || { prompt_tokens: 0, completion_tokens: 0 }, seconds = (awakeMs() - t) / 1000;
    stats.tokensPerSecond = Math.round((usage.completion_tokens / Math.max(0.5, seconds)) * 10) / 10;
    return { message: tidy(r.choices[0].message), finish: r.choices[0].finish_reason, usage, seconds, peakGB: 0 };
  }
  clearTimeout(idleTimer); busy++;
  try {
    if (loaded !== model && proc) unload();
    loaded = model;
    // Only one of the two apps has a model loaded at a time.
    try { while (!proc && !ready && !take(app.name)) { if (signal?.aborted) throw new Error('stopped'); stats.waitingFor = taken(); await sleep(1000); } } finally { stats.waitingFor = ''; }
    ready ??= start(model).catch((e) => { ready = null; throw e; });
    await ready;
    if (signal?.aborted) throw new Error('stopped');
    stats.state = 'working';
    const t = awakeMs(); stepPeak = 0;
    const send = () => post({ messages: sameText ? asSeen(messages) : messages, tools, ...(choice && { tool_choice: choice }), max_tokens: maxTokens, temperature, seed, top_p: 0.95, top_k: 20, chat_template_kwargs: { enable_thinking: think, ...effort(model, think), ...(sameText && { preserve_thinking: true }) } }, signal, onDelta);
    const r = await send().catch((e) => { if (picky.has(model) || signal?.aborted || !/reasoning.?effort/i.test(e.message)) throw e; picky.add(model); return send(); });
    stats.tokensPerSecond = Math.round((r.usage.completion_tokens / Math.max(0.5, (awakeMs() - t) / 1000)) * 10) / 10;
    if (stats.helping?.running && r.timings?.draft_n > 0) { stats.helping.guessed += r.timings.draft_n; stats.helping.right += r.timings.draft_n_accepted || 0; }
    return { message: tidy(r.choices[0].message), finish: r.choices[0].finish_reason, usage: r.usage, seconds: (awakeMs() - t) / 1000, peakGB: Math.max(stepPeak, stats.memoryGB) };
  } catch (e) {
    // llama.cpp stops writing as soon as a streamed answer is hung up on, so it can stay loaded.
    if (signal?.aborted && onDelta && proc && stats.state === 'working' && /\.gguf$|\/blobs\//.test(model)) throw new Error('stopped');
    // The model server keeps working on abandoned requests, so a failed one means a restart.
    // The connection drops a moment before the process is reported gone; give it time, or a crash looks like a network blip.
    for (let i = 0; i < 10 && proc && !signal?.aborted; i++) await sleep(100);
    const died = !proc, tail = died ? lastError() : '', bad = died && !stopReason ? whyNot(logNow()) : ''; unload();
    if (stopReason) throw Object.assign(new Error(`The model ${stopReason}.`), { memory: true });
    if (bad) { cannotLoad(model, bad); throw Object.assign(new Error(`${bad}, so it cannot be used. Pick another one in Models.`), { broken: true }); }
    if (died && tail) throw Object.assign(new Error(`The model stopped: ${tail}`), { memory: /insufficient memory|out of memory|unable to allocate/i.test(tail) });
    throw e;
  } finally {
    busy--;
    if (proc && !busy) { stats.state = 'ready'; clearTimeout(idleTimer); idleTimer = setTimeout(unload, settings.idleSeconds * 1000); }
  }
}

// Models name their levels of thinking differently, and some refuse a name they do not know. Those get the names they share.
const picky = new Set(), effort = (model, think) => (picky.has(model) ? (think ? { reasoning_effort: 'low' } : {}) : { reasoning_effort: think ? 'medium' : 'low' });
const logNow = () => { try { return fs.readFileSync(path.join(HOME, 'model.log'), 'utf8'); } catch { return ''; } };
function lastError() {
  try { return logNow().trim().split('\n').reverse().find((l) => /error|exception|insufficient|abort|allocate/i.test(l))?.slice(0, 200) || 'no reason given'; } catch { return ''; }
}

// Plain http rather than fetch: reading a long prompt can take minutes before the first byte.
function post(body, signal, onDelta) {
  if (onDelta) body = { ...body, stream: true, stream_options: { include_usage: true } };
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/v1/chat/completions', method: 'POST', headers: { 'content-type': 'application/json' }, signal }, (res) => {
      if (onDelta && /event-stream/.test(res.headers['content-type'] || '')) return void gather(res, onDelta).then(resolve, reject);
      let s = ''; res.setEncoding('utf8').on('data', (d) => (s += d)).on('error', reject).on('end', () => {
        try { const j = JSON.parse(s); j.choices ? resolve(j) : reject(new Error('Model error: ' + s.slice(0, 300))); } catch { reject(new Error('Model error: ' + s.slice(0, 300))); }
      });
    });
    const cancel = afterAwake(10 * 60000, () => req.destroy(new Error('The model took too long on one step.')));
    req.on('close', cancel);
    req.on('error', reject); req.end(JSON.stringify(body));
  });
}
process.on('exit', () => proc?.kill('SIGKILL'));

// Puts a streamed answer together again, and passes each new bit on as it arrives.
export async function gather(res, onDelta) {
  const m = { role: 'assistant', content: '' }, calls = [], sorted = gatherer((d) => onDelta(d)); let rest = '', finish = null, usage = null, timings = null;
  const line = (l) => {
    if (!l.startsWith('data:')) return; const text = l.slice(5).trim(); if (!text || text === '[DONE]') return;
    const j = JSON.parse(text); if (j.error) throw new Error('Model error: ' + String(j.error.message || JSON.stringify(j.error)).slice(0, 300));
    if (j.usage) usage = j.usage; if (j.timings) timings = j.timings;
    const c = j.choices?.[0]; if (!c) return; if (c.finish_reason) finish = c.finish_reason;
    const d = c.delta || {}, thought = d.reasoning_content ?? d.reasoning;
    if (thought) { m.reasoning_content = (m.reasoning_content || '') + thought; onDelta({ thought }); }
    if (d.content) sorted.push(d.content);
    for (const t of d.tool_calls || []) {
      const at = t.index ?? calls.length, k = (calls[at] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
      if (t.id) k.id = t.id; if (t.function?.name) k.function.name += t.function.name; if (t.function?.arguments) k.function.arguments += t.function.arguments;
      onDelta({ call: k.function.name, args: k.function.arguments });
    }
  };
  res.setEncoding('utf8');
  for await (const d of res) { rest += d; const ls = rest.split('\n'); rest = ls.pop(); ls.forEach(line); }
  if (rest) line(rest);
  if (!finish) throw new Error('The model stopped in the middle of its answer.');
  const said = sorted.end(); m.content = said.content; if (said.thought) m.reasoning_content = [m.reasoning_content, said.thought].filter(Boolean).join('\n\n');
  const own = calls.filter(Boolean), real = own.length ? own : said.calls; if (real.length) m.tool_calls = real.map((c, i) => ({ ...c, id: c.id || `call_${i}` }));
  return { choices: [{ message: m, finish_reason: finish }], usage: usage || { prompt_tokens: 0, completion_tokens: 0 }, ...(timings && { timings }) };
}
