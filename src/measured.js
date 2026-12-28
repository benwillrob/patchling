import path from 'node:path';
import { HOME, readJSON, writeJSON } from './config.js';

// What this Mac really does with each model, learned from normal work. Replaces the estimates.
const file = path.join(HOME, 'measured.json');
const all = readJSON(file, {});

// Time for a step = tokens read * a + tokens written * b. Fit a and b over many steps,
// fading old ones so the figures follow the Mac as it changes.
export function addStep(s = {}, { read, written, seconds, spareGB }) {
  const k = 0.97, o = { n: (s.n || 0) + 1 };
  const add = (key, v) => { o[key] = (s[key] || 0) * k + v; };
  add('rr', read * read); add('rw', read * written); add('ww', written * written); add('rs', read * seconds); add('ws', written * seconds);
  // Memory beyond weights and conversation: jump up at once, come down slowly.
  const g = Math.min(4, Math.max(0.5, spareGB));
  o.overheadGB = Number.isFinite(g) ? (!s.overheadGB || g > s.overheadGB ? g : s.overheadGB * 0.9 + g * 0.1) : s.overheadGB;
  return o;
}
export function speeds(s) {
  if (!s || s.n < 6) return null;
  const d = s.rr * s.ww - s.rw * s.rw; if (d <= 1e-6 * s.rr * s.ww) return null; // steps too alike to tell apart
  const a = (s.rs * s.ww - s.ws * s.rw) / d, b = (s.ws * s.rr - s.rs * s.rw) / d;
  return a > 0 && b > 0 && b < 10 ? { read: 1 / a, write: 1 / b } : null;
}
export const measured = (model) => ({ speed: speeds(all[model]), overheadGB: all[model]?.overheadGB });
export const measuredModels = () => Object.keys(all);
export function record(model, step) { all[model] = addStep(all[model], step); try { writeJSON(file, all); } catch {} }
