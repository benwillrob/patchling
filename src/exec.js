import { spawn } from 'node:child_process';
import { afterAwake } from './awake.js';

// Runs a command in its own process group so everything it starts can be killed.
export function exec(cmd, args, { cwd, env, timeout = 120000, maxOutput = 200000, signal } = {}) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve({ code: -1, out: '', stdout: '', aborted: true });
    let out = '', stdout = '', timedOut = false;
    const p = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const kill = () => { try { process.kill(-p.pid, 'SIGKILL'); } catch {} };
    const cancelTimer = afterAwake(timeout, () => { timedOut = true; kill(); });
    signal?.addEventListener('abort', kill, { once: true });
    const clip = (s) => (s.length > maxOutput * 1.5 ? s.slice(0, maxOutput / 2) + '\n...\n' + s.slice(-maxOutput / 2) : s);
    p.stdout.setEncoding('utf8').on('data', (d) => { out = clip(out + d); if (stdout.length < 2e7) stdout += d; });
    p.stderr.setEncoding('utf8').on('data', (d) => { out = clip(out + d); });
    const done = (code) => { cancelTimer(); signal?.removeEventListener('abort', kill); kill(); resolve({ code, out, stdout, timedOut, aborted: !!signal?.aborted }); };
    p.on('error', (e) => { out += e.message; done(127); });
    // 'exit', not 'close': a leftover background child may hold the pipes open.
    p.on('exit', (code) => setTimeout(() => done(code ?? -1), 50));
  });
}
