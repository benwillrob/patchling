import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Patchling Fixit and Patchling Code each load their own model, and two at once would fill the memory. So whoever wants
// one takes a turn here first: a small file that says which app has a model loaded. A file left by an app that
// has quit counts for nothing.
const file = process.env.PATCHLING_TURNS || path.join(process.env.PATCHLING_HOME && process.env.NODE_TEST_CONTEXT ? process.env.PATCHLING_HOME : path.join(os.homedir(), '.patchling'), 'model.turn');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const read = () => { try { const t = JSON.parse(fs.readFileSync(file, 'utf8')); return t.pid !== process.pid && alive(t.pid) ? t : null; } catch { return null; } };

// The other app that has a model loaded now, or an empty text.
export const taken = () => read()?.app || '';
export function take(app) {
  for (let i = 0; i < 2; i++) {
    try { fs.writeFileSync(file, JSON.stringify({ app, pid: process.pid }), { flag: 'wx', mode: 0o600 }); return true; } catch (e) {
      if (e.code !== 'EEXIST') return true; // never let this stop the work
      if (read()) return false;
      try { if (JSON.parse(fs.readFileSync(file, 'utf8')).pid === process.pid) return true; } catch {}
      fs.rmSync(file, { force: true });
    }
  }
  return false;
}
export function give() { try { if (JSON.parse(fs.readFileSync(file, 'utf8')).pid === process.pid) fs.rmSync(file, { force: true }); } catch {} }
process.on('exit', give);
