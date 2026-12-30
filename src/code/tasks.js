import { execFile, spawn } from 'node:child_process';
import { wrap } from '../sandbox.js';
import { clip } from '../tools.js';

// Commands that keep running while the chat goes on, such as a server for the website being built.
export const tasks = new Map(); let n = 0; const MOST = 4;
export const tasksOf = (chat) => [...tasks.values()].filter((t) => t.chat === chat).map(({ id, command, state, code }) => ({ id, command, state, code }));
export function startTask(chat, repo, tmp, command, options, onEnd = () => {}) {
  if ([...tasks.values()].filter((t) => t.state === 'running').length >= MOST) throw new Error(`${MOST} commands are already running in the background. Stop one first.`);
  const w = wrap(repo, tmp, command, { ...options, local: true }), p = spawn(w.cmd, w.args, { cwd: w.cwd, env: w.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const t = { id: `b${++n}`, chat, command, state: 'running', code: null, out: '', read: 0, pid: p.pid, window: !!options.window, online: !!options.network };
  const add = (d) => { t.out += d; if (t.out.length > 2e5) { const cut = t.out.length - 1e5; t.out = t.out.slice(cut); t.read = Math.max(0, t.read - cut); } };
  p.stdout.setEncoding('utf8').on('data', add); p.stderr.setEncoding('utf8').on('data', add);
  p.on('error', (e) => { add(e.message); end(127); }); p.on('exit', (code) => setTimeout(() => end(code ?? -1), 50));
  function end(code) { if (t.state !== 'running') return; t.state = 'ended'; t.code = code; kill(t); onEnd(t); }
  tasks.set(t.id, t); const ended = [...tasks.values()].filter((x) => x.state !== 'running'); if (ended.length > 20) tasks.delete(ended[0].id); return t;
}
const kill = (t) => { try { process.kill(-t.pid, 'SIGKILL'); } catch {} };
const get = (chat, id) => { const t = tasks.get(id); if (!t || t.chat !== chat) throw new Error(`There is no background command ${id}.`); return t; };
export function outputOf(chat, id, max = 4000) { const t = get(chat, id), fresh = t.out.slice(t.read); t.read = t.out.length; return `${t.state === 'running' ? 'Still running.' : `It ended with code ${t.code}.`}\n${clip(fresh.trim(), max) || 'Nothing new was printed.'}`; }
// What programs with a window printed while the person used them, such as an error after a click.
export const news = (chat) => [...tasks.values()].filter((t) => t.chat === chat && t.window && t.out.slice(t.read).trim()).map((t) => `[While the person used the window of ${t.id} (${t.command}), it printed this. ${outputOf(chat, t.id, 2500)}]`).join('\n\n');
// The programs with a window that are open now, and the processes that belong to one of them.
export const windows = (chat) => [...tasks.values()].filter((t) => t.chat === chat && t.window && t.state === 'running');
export const pidsOf = (t) => new Promise((ok) => execFile('/bin/ps', ['-axo', 'pid=,pgid='], (e, out) => ok(String(out || '').split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter(([, group]) => group === t.pid).map(([pid]) => pid))));
export function stopTask(chat, id) { const t = get(chat, id); if (t.state === 'running') { t.state = 'stopped'; kill(t); } return t; }
export function stopTasks(chat) { for (const t of [...tasks.values()]) if (!chat || t.chat === chat) { if (t.state === 'running') { t.state = 'stopped'; kill(t); } tasks.delete(t.id); } }
export function stopOnline() { for (const t of tasks.values()) if (t.online && t.state === 'running') { t.state = 'stopped'; kill(t); } }
process.on('exit', () => stopTasks());
