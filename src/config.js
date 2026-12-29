import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { gpuGB } from './gpu.js';
import crypto from 'node:crypto';

// The tests delete fixes and models. Without a folder of their own they would delete the real ones.
if (process.env.NODE_TEST_CONTEXT && !process.env.PATCHLING_HOME) throw new Error('Run the tests with npm test, so that they get a folder of their own.');
export const HOME = process.env.PATCHLING_HOME || path.join(os.homedir(), '.patchling');
export const JOBS = path.join(HOME, 'jobs');
export const WORK = path.join(HOME, 'work');
fs.mkdirSync(JOBS, { recursive: true, mode: 0o700 });
fs.mkdirSync(WORK, { recursive: true, mode: 0o700 });

// Finder-launched apps get a bare PATH, so add the usual tool locations.
const extra = ['/opt/homebrew/bin', '/usr/local/bin', '/Library/Frameworks/Python.framework/Versions/Current/bin'];
process.env.PATH = [...new Set([...(process.env.PATH || '').split(':'), ...extra, '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].filter(Boolean).join(':');

const HUB = path.join(os.homedir(), '.cache/huggingface/hub');
function findModel() {
  const dir = path.join(HUB, 'models--ornith-ai--Ornith-1.5-9B-MLX-4bit/snapshots');
  try { return path.join(dir, fs.readdirSync(dir).filter((d) => !d.startsWith('.'))[0]); } catch { return ''; }
}

const file = path.join(HOME, 'settings.json');
const defaults = {
  model: '',            // path to an MLX model folder; empty = find Ornith 9B
  memoryCapGB: 8,       // the model process is stopped if it goes over this
  maxContext: 24000,    // longest conversation; the memory limit usually sets a lower one
  idleSeconds: 60,      // unload the model after this long with nothing to do
  maxSteps: 40,
  pluggedInOnly: false,
  autoPR: false,        // open draft pull requests without asking, unless holdReason() objects
  autoRandom: false,    // the same for fixes started with the random issue button, on public projects too
  library: 'shared',    // solved problems: 'shared' (falls back to local), 'local' or 'off'
  watchMinutes: 10,
  label: 'patchling',
  repos: {},            // "owner/name": { watch, setup, test }
};
// The most a person can choose. The graphics chip gets about three quarters of the memory (17.8 of 24 GB on an M3), so more would do nothing
// unless the person has raised that limit, see gpu.js.
export const maxMemoryGB = Math.max(8, Math.floor((os.totalmem() / 1024 ** 3) * 0.75), Math.floor(gpuGB()));
// The most Patchling Fixit suggests for itself: it should feel like a background app.
export const politeGB = (os.totalmem() / 1024 ** 3) * 0.4;
export const settings = { ...defaults, ...readJSON(file, {}) };
export const modelPath = () => settings.model || findModel();
export function saveSettings(patch = {}) {
  Object.assign(settings, patch);
  writeJSON(file, settings);
}
export function readJSON(f, fallback) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } }
export function writeJSON(f, data) {
  fs.writeFileSync(f + '.tmp', JSON.stringify(data, null, 1), { mode: 0o600 });
  fs.renameSync(f + '.tmp', f);
}

const tokenFile = path.join(HOME, 'token');
if (!fs.existsSync(tokenFile)) fs.writeFileSync(tokenFile, crypto.randomBytes(24).toString('hex'), { mode: 0o600 });
export const token = fs.readFileSync(tokenFile, 'utf8').trim();
