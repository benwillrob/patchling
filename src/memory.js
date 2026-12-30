import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isTable, partsOf } from './ondisk.js';
import { execFileSync } from 'node:child_process';
import { helperFor } from './helpers.js';

const GB = 1024 ** 3;
export const tokensIn = (text) => Math.ceil((text || '').length / 3.2); // slightly high for code, on purpose

// Measured on Ornith 9B: 1 GB beyond the weights while reading, then about 1 GB per 6,000 tokens.
export const OVERHEAD = 1, PER_TOKEN = 0.00016, FILL = 0.97;
const half = (x) => Math.ceil(x * 2) / 2;
// Smallest limit a model can work in, and the limit where it stops having to forget things.
export const smallestGB = (weights, overhead = OVERHEAD) => half((weights + overhead + 5000 * PER_TOKEN) / FILL);
export const comfortableGB = (weights, overhead = OVERHEAD) => half((weights + overhead + 10000 * PER_TOKEN) / FILL);

// The longest conversation a limit allows, so a bigger limit really is used.
export const contextFor = (weights, limitGB, most, overhead = OVERHEAD) => Math.round(Math.min(most, Math.max(4000, (limitGB * FILL - weights - overhead) / PER_TOKEN)));

// Works out how long the conversation may get before the model would run out of room.
export function createPlanner({ weightsGB, capGB, maxTokens, overheadGB = OVERHEAD, freeGB = () => Infinity, usedGB = () => 0, perToken = PER_TOKEN }) {
  let overhead = overheadGB, caution = 1;
  return {
    budget() {
      // The Mac may have less to give than the limit allows, so leave 2 GB for everything else.
      const base = weightsGB + overhead, limit = typeof capGB === 'function' ? capGB() : capGB;
      const real = Math.max(usedGB(), 0) + Math.max(0, freeGB() - 2);
      const room = (Math.min(limit, usedGB() ? real : Math.max(real, base)) * FILL - base) / perToken;
      return Math.round(Math.min(maxTokens, Math.max(4000, room * caution)));
    },
    observe(peakGB, tokens) { overhead = Math.max(overhead, Math.min(4, peakGB - weightsGB - tokens * perToken)); },
    ranOut() { caution = Math.max(0.4, caution * 0.7); },
  };
}

export function weightsGB(model) {
  try {
    if (fs.statSync(model).isFile()) return partsOf(model).reduce((n, f) => n + (isTable(f) ? 0 : fs.statSync(f).size), 0) / GB + (helperFor(model)?.GB || 0);
    return fs.readdirSync(model).filter((f) => f.endsWith('.safetensors')).reduce((n, f) => n + fs.statSync(path.join(model, f)).size, 0) / GB;
  } catch { return 5; }
}
export function freeGB() {
  try { return (+execFileSync('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level'], { encoding: 'utf8' }) / 100) * (os.totalmem() / GB); } catch { return Infinity; }
}

export const sizeOf = (messages) => messages.reduce((n, m) => n + 8 + tokensIn(m.content) + tokensIn(m.reasoning_content) + (m.tool_calls || []).reduce((k, c) => k + 12 + tokensIn(c.function.arguments), 0), 0);
