import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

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
  contextTokens: 12000, // older tool output is trimmed past this
  idleSeconds: 60,      // unload the model after this long with nothing to do
  maxSteps: 40,
  pluggedInOnly: false,
  watchMinutes: 10,
  label: 'patchling',
  repos: {},            // "owner/name": { watch, setup, test }
};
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
