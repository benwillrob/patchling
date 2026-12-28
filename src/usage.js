import os from 'node:os';
import { execFile } from 'node:child_process';

// Where the model's work happens. macOS reports GPU time per app without admin rights.
const run = (cmd, args) => new Promise((ok) => execFile(cmd, args, { timeout: 5000, maxBuffer: 1 << 25 }, (e, out) => ok(e ? '' : out)));

export function parseGPU(text) { // -> Map of pid to nanoseconds of GPU time
  const out = new Map(); let time = 0;
  for (const line of text.split('\n')) {
    if (line.includes('"AppUsage"')) time = [...line.matchAll(/"accumulatedGPUTime"=(\d+)/g)].reduce((n, m) => n + +m[1], 0);
    const pid = line.match(/"IOUserClientCreator" = "pid (\d+),/)?.[1];
    if (pid) { out.set(+pid, (out.get(+pid) || 0) + time); time = 0; }
  }
  return out;
}
export const parseCPU = (s) => { const p = s.trim().split(/[-:]/).map(Number); return s.trim() && p.every(Number.isFinite) ? p.reduce((n, x, i) => n + x * [1, 60, 3600, 86400][p.length - 1 - i], 0) : NaN; };

// Where the model is loaded, like the PROCESSOR column of `ollama ps`: the share of its memory
// on the GPU, read from llama.cpp's load report. MLX always loads everything on the GPU.
export function placement(log) {
  // All layers on the GPU counts as 100%: the word table always stays on the CPU, and that costs nothing.
  const layers = log.match(/offloaded (\d+)\/(\d+) layers to GPU/);
  if (layers && layers[1] === layers[2]) return 100;
  if (layers && layers[1] === '0') return 0;
  let gpu = 0, cpu = 0;
  for (const [, where, size] of log.matchAll(/:\s+(\S+)\s+(?:model|KV|RS|compute|output)\s+buffer size =\s*([\d.]+) MiB/g)) {
    if (/^(CPU|BLAS|AMX)|_Host$/.test(where)) cpu += +size; else gpu += +size;
  }
  if (!gpu && !cpu) return null;
  const share = (gpu / (gpu + cpu)) * 100;
  return Math.min(99, Math.max(1, Math.round(share)));
}

const clamp = (x) => Math.round(Math.min(100, Math.max(0, x)));
export function compare(a, b, pid, cores = os.cpus().length) {
  const s = (b.at - a.at) / 1000, busy = (id) => Math.max(0, (b.gpu.get(id) || 0) - (a.gpu.get(id) ?? (b.gpu.get(id) || 0))) / 1e9;
  if (s <= 0 || !b.gpu.has(pid)) return { gpu: null, cpu: null, otherGPU: null };
  let others = 0; for (const id of b.gpu.keys()) if (id !== pid) others += busy(id);
  return { gpu: clamp((busy(pid) / s) * 100), otherGPU: clamp((others / s) * 100), cpu: Number.isFinite(b.cpu - a.cpu) ? clamp(((b.cpu - a.cpu) / s / cores) * 100) : null };
}

// GPU time is only added when a piece of work ends, so compare over about 12 seconds.
export function createSampler(pid) {
  const past = [];
  return async () => {
    const [g, c] = await Promise.all([run('/usr/sbin/ioreg', ['-r', '-c', 'AGXDeviceUserClient', '-l', '-w0']), run('/bin/ps', ['-o', 'time=', '-p', String(pid)])]);
    past.push({ at: Date.now(), gpu: parseGPU(g), cpu: parseCPU(c) });
    while (past.length > 2 && past.at(-1).at - past[1].at >= 12000) past.shift();
    return past.at(-1).at - past[0].at >= 5000 ? compare(past[0], past.at(-1), pid) : null;
  };
}
