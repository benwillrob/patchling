import { spawn } from 'node:child_process';
import { exec } from './exec.js';

// Signing in uses GitHub's one-time code page through gh. Patchling never sees a password,
// and gh keeps the resulting login in the macOS keychain.
const GH = process.env.PATCHLING_GH || 'gh';
let proc = null, login = { state: 'idle' };
const env = () => ({ ...process.env, GH_PROMPT_DISABLED: '1' });

export async function account() {
  const r = await exec(GH, ['api', 'user', '--jq', '.login'], { timeout: 20000, env: env() });
  if (r.code === 0) return { user: r.stdout.trim() };
  if (r.code === 127) return { user: null, error: 'The GitHub command line tool is missing. Install it with: brew install gh' };
  return /401|credentials|auth login|not logged/i.test(r.out) ? { user: null } : { user: null, error: 'Could not reach GitHub.' };
}
export const loginStatus = () => login;
export function cancelLogin() { const p = proc; proc = null; login = { state: 'idle' }; p?.kill(); }

// `host` is another address for companies with a GitHub of their own.
export function startLogin(host = 'github.com') {
  if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(host)) throw new Error('That is not the address of a GitHub server.');
  cancelLogin();
  return new Promise((resolve) => {
    const mine = (login = { state: 'starting' }); let out = '';
    const p = (proc = spawn(GH, ['auth', 'login', '-h', host, '-p', 'https', '-w', '--skip-ssh-key', '-s', 'workflow'], { env: env(), stdio: ['ignore', 'pipe', 'pipe'] }));
    const read = (d) => {
      out += d; const m = out.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/);
      if (m && mine.state === 'starting') { Object.assign(mine, { state: 'waiting', code: m[0], url: `https://${host}/login/device` }); resolve(mine); }
    };
    p.stdout.on('data', read); p.stderr.on('data', read);
    const end = (code) => {
      if (proc === p) proc = null;
      Object.assign(mine, code === 0 ? { state: 'done' } : { state: 'failed', error: /expired/i.test(out) ? 'That code expired. Try again.' : 'GitHub sign-in did not finish. Try again.' });
      delete mine.code; resolve(mine);
    };
    p.on('error', () => end(1)); p.on('close', end);
  });
}
process.on('exit', () => proc?.kill());
