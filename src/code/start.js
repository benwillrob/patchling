import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Patchling Code shares Patchling Fixit's engine but keeps its own folder, so chats and settings stay apart.
// The downloaded models are the same ones: its models folder is a link to Patchling Fixit's.
const main = path.join(os.homedir(), '.patchling'), own = process.env.PATCHLING_HOME || path.join(os.homedir(), '.patchling-code');
process.env.PATCHLING_HOME = own;
// The same model, by its place in this app's folder.
const here = (m) => (typeof m === 'string' ? m.replace(`${main}/models/`, `${own}/models/`) : m);
fs.mkdirSync(own, { recursive: true, mode: 0o700 });
if (!process.env.PATCHLING_CODE_ALONE) {
  const models = path.join(own, 'models');
  try { fs.lstatSync(models); } catch { fs.mkdirSync(path.join(main, 'models'), { recursive: true, mode: 0o700 }); fs.symlinkSync(path.join(main, 'models'), models); }
  // The first time, start with the model and memory limit that were chosen in Patchling Fixit.
  const file = path.join(own, 'settings.json');
  if (!fs.existsSync(file)) {
    let from = {}; try { from = JSON.parse(fs.readFileSync(path.join(main, 'settings.json'), 'utf8')); } catch {} // Patchling Fixit was never set up here
    const { modelName, memoryCapGB } = from, model = here(from.model);
    // A person reads and thinks between questions, so the model stays loaded longer than for a fix, and a chat may get longer.
    fs.writeFileSync(file, JSON.stringify({ model, modelName, memoryCapGB, idleSeconds: 180, maxContext: 32000, maxSteps: 60 }), { mode: 0o600 });
  }
  if (!fs.existsSync(path.join(own, 'measured.json'))) try { fs.writeFileSync(path.join(own, 'measured.json'), fs.readFileSync(path.join(main, 'measured.json'), 'utf8').replaceAll(`${main}/models/`, `${own}/models/`), { mode: 0o600 }); } catch {}
}
// Git can be told by a project to start a program of its own. The app's own git calls never do that.
Object.assign(process.env, { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'core.hooksPath', GIT_CONFIG_VALUE_1: '/dev/null', GIT_OPTIONAL_LOCKS: '0' });
await import('./server.js');
