import { spawn } from 'node:child_process';

// The coffee button: stops the Mac falling asleep by itself while Patchling Fixit is open, on battery too.
// It ends with the engine, and starts switched off each time so it cannot drain a battery unnoticed.
let proc = null;
export const awake = () => !!proc;
export function setAwake(on) {
  if (!on) { const p = proc; proc = null; p?.kill(); return; }
  if (proc) return;
  const p = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
  proc = p;
  const gone = () => { if (proc === p) proc = null; };
  p.on('error', gone); p.on('exit', gone);
}
process.on('exit', () => proc?.kill());
