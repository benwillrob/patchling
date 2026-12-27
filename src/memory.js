import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const GB = 1024 ** 3;
export const tokensIn = (text) => Math.ceil((text || '').length / 3.2); // slightly high for code, on purpose

// Works out how long the conversation may get before the model would run out of room.
// Measured on Ornith 9B: weights + 0.9 GB once loaded, then about 1 GB per 8,000 tokens.
export function createPlanner({ weightsGB, capGB, maxTokens, freeGB = () => Infinity, usedGB = () => 0 }) {
  let perToken = 0.000125, caution = 1;
  const base = weightsGB + 0.9;
  return {
    budget() {
      // The Mac may have less to give than the limit allows, so leave 2 GB for everything else.
      const real = Math.max(usedGB(), 0) + Math.max(0, freeGB() - 2);
      const cap = Math.min(capGB, usedGB() ? real : Math.max(real, base));
      const room = (cap * 0.94 - base) / perToken;
      return Math.round(Math.min(maxTokens, Math.max(3000, room * caution)));
    },
    // Learn from what really happened; only ever become more careful.
    observe(peakGB, tokens) { if (tokens > 3000 && peakGB > base) perToken = Math.max(perToken, Math.min(0.0006, (peakGB - base) / tokens)); },
    ranOut() { caution = Math.max(0.4, caution * 0.7); },
  };
}

export function weightsGB(model) {
  try {
    if (fs.statSync(model).isFile()) return fs.statSync(model).size / GB;
    return fs.readdirSync(model).filter((f) => f.endsWith('.safetensors')).reduce((n, f) => n + fs.statSync(path.join(model, f)).size, 0) / GB;
  } catch { return 5; }
}
export function freeGB() {
  try { return (+execFileSync('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level'], { encoding: 'utf8' }) / 100) * (os.totalmem() / GB); } catch { return Infinity; }
}

const GONE = '[output cleared to save memory; call the tool again if you need it]';
export const sizeOf = (messages) => messages.reduce((n, m) => n + 8 + tokensIn(m.content) + tokensIn(m.reasoning_content) + (m.tool_calls || []).reduce((k, c) => k + 12 + tokensIn(c.function.arguments), 0), 0);

// Shrinks the conversation to a target size, oldest and least useful parts first.
// It cuts well below the budget in one go, because each cut makes the model re-read everything.
export function compact(messages, target, overhead = 0) {
  const fits = () => sizeOf(messages) + overhead <= target;
  const old = messages.slice(2, -4);
  for (const m of old) { if (fits()) return; delete m.reasoning_content; }
  for (const m of old) { if (fits()) return; if (m.role === 'tool' && m.content.length > GONE.length) m.content = GONE; }
  for (const m of old) for (const c of m.tool_calls || []) {
    if (fits()) return;
    const a = JSON.parse(c.function.arguments);
    for (const k of ['content', 'old_text', 'new_text']) if (a[k]?.length > 200) a[k] = a[k].slice(0, 80) + ' ...[cleared]';
    c.function.arguments = JSON.stringify(a);
  }
  // Still too big: thin out the newest messages too, a little more each round.
  for (let keep = Math.floor(target * 0.8); keep >= 200 && !fits(); keep = Math.floor(keep / 2))
    for (const m of messages.slice(2)) {
      if (fits()) return;
      if (m.reasoning_content?.length > keep) m.reasoning_content = m.reasoning_content.slice(-keep);
      if (m.role === 'tool' && m.content.length > keep + 40) m.content = m.content.slice(0, keep) + '\n[rest cleared to save memory]';
    }
}
