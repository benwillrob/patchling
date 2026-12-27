import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { exec } from './exec.js';
import { afterAwake, awakeMs } from './awake.js';
import { settings, modelPath, HOME } from './config.js';

let stopReason = '', loaded = '', proc = null, port = 0, ready = null, idleTimer = null, busy = 0;
export const stats = { state: 'unloaded', memoryGB: 0, peakGB: 0, capHits: 0, tokensPerSecond: 0 };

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
  const p = gguf ? spawn('/usr/bin/nice', ['-n', '10', 'llama-server', '-m', model, '--host', '127.0.0.1', '--port', String(port), '--offline', '--no-webui', '--jinja',
    '-c', String(settings.contextTokens + 5000), '-np', '1', '-ngl', '999', '-fit', 'off', '-cram', '256', '-lm', 'none', '--no-mmproj'], { stdio: ['ignore', log, log] })
    : spawn('/usr/bin/nice', ['-n', '10', interpreter(), '-c', boot, '--model', model, '--host', '127.0.0.1', '--port', String(port),
    '--allowed-origins', 'http://127.0.0.1', '--prompt-cache-size', '6', '--prompt-cache-bytes', '900000000', '--prefill-step-size', '1024'],
  { stdio: ['ignore', log, log], env: { ...process.env, HF_HUB_OFFLINE: '1' } });
  fs.closeSync(log);
  proc = p;
  p.on('error', () => {});
  p.on('exit', () => { if (proc === p) { proc = null; ready = null; stats.state = 'unloaded'; stats.memoryGB = 0; } });
  watch(p, capGB);
  for (let i = 0; i < 240; i++) {
    if (proc !== p) throw new Error('The model stopped while loading. See ' + path.join(HOME, 'model.log'));
    if (await fetch(`http://127.0.0.1:${port}${gguf ? '/health' : '/v1/models'}`).then((r) => r.ok, () => false)) { stats.state = 'ready'; return; }
    await sleep(500);
  }
  unload(); throw new Error('The model took too long to load.');
}

async function watch(p, capGB) {
  while (proc === p) {
    const { stdout } = await exec('/usr/bin/footprint', [String(p.pid)], { timeout: 10000 });
    const m = stdout.match(/phys_footprint:\s*([\d.]+)\s*(KB|MB|GB)/);
    if (m && proc === p) {
      stats.memoryGB = +m[1] * { KB: 1e-6, MB: 1 / 1024, GB: 1 }[m[2]];
      stats.peakGB = Math.max(stats.peakGB, stats.memoryGB); stepPeak = Math.max(stepPeak, stats.memoryGB);
      if (stats.memoryGB > capGB) { stats.capHits++; stopReason = `went over the ${capGB} GB memory limit`; unload(); return; }
    }
    await sleep(2000);
  }
}

export function unload() {
  clearTimeout(idleTimer);
  const p = proc; proc = null; ready = null; stats.state = 'unloaded'; stats.memoryGB = 0;
  p?.kill('SIGKILL');
}

export async function chat(messages, tools, { signal, maxTokens = 3000, think = true, model = modelPath() } = {}) {
  clearTimeout(idleTimer); busy++;
  try {
    if (loaded !== model && proc) unload();
    loaded = model;
    ready ??= start(model).catch((e) => { ready = null; throw e; });
    await ready;
    if (signal?.aborted) throw new Error('stopped');
    stats.state = 'working';
    const t = awakeMs(); stepPeak = 0;
    const r = await post({ messages, tools, max_tokens: maxTokens, temperature: 0.6, top_p: 0.95, top_k: 20, chat_template_kwargs: { enable_thinking: think } }, signal);
    stats.tokensPerSecond = Math.round((r.usage.completion_tokens / Math.max(0.5, (awakeMs() - t) / 1000)) * 10) / 10;
    return { message: r.choices[0].message, finish: r.choices[0].finish_reason, usage: r.usage, seconds: (awakeMs() - t) / 1000, peakGB: Math.max(stepPeak, stats.memoryGB) };
  } catch (e) {
    // The model server keeps working on abandoned requests, so a failed one means a restart.
    const died = !proc, tail = died ? lastError() : ''; unload();
    if (stopReason) throw Object.assign(new Error(`The model ${stopReason}.`), { memory: true });
    if (died && tail) throw Object.assign(new Error(`The model stopped: ${tail}`), { memory: /insufficient memory|out of memory|unable to allocate/i.test(tail) });
    throw e;
  } finally {
    busy--;
    if (proc && !busy) { stats.state = 'ready'; clearTimeout(idleTimer); idleTimer = setTimeout(unload, settings.idleSeconds * 1000); }
  }
}

function lastError() {
  try { return fs.readFileSync(path.join(HOME, 'model.log'), 'utf8').trim().split('\n').reverse().find((l) => /error|exception|insufficient|abort|allocate/i.test(l))?.slice(0, 200) || 'no reason given'; } catch { return ''; }
}

// Plain http rather than fetch: reading a long prompt can take minutes before the first byte.
function post(body, signal) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/v1/chat/completions', method: 'POST', headers: { 'content-type': 'application/json' }, signal }, (res) => {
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
