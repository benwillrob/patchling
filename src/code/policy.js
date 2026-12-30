import fs from 'node:fs';
import { settings, saveSettings } from '../config.js';
import { guard } from '../sandbox.js';
import { address, allow } from '../remote.js';
import { closeAll } from './mcp.js';
import { stopOnline } from './tasks.js';
import { closeOnline } from './browser.js';
import { cancelDownload } from '../suggest.js';

// Whether this app may go online. A company says so in a file that only an administrator of the Mac can change, and then
// nobody can switch it in the app. Without that file it is a switch in the app. The team server is always reachable.
// {"internet": false, "server": "https://ai.company.com"}, where "server" is the only team server that may be used.
export const FILE = (process.env.NODE_TEST_CONTEXT && process.env.PATCHLING_POLICY) || '/Library/Application Support/Patchling Code/policy.json';
// Read again each time, so a change counts at once. A file that cannot be read blocks, because somebody meant to set something.
export function company() {
  let p; try { p = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (!p || typeof p !== 'object' || Array.isArray(p)) throw 0; } catch (e) { return e?.code === 'ENOENT' ? { blocked: false, server: '' } : { blocked: true, server: '', problem: `The rules of your company in ${FILE} cannot be read, so the internet stays blocked.` }; }
  let server = '', problem = ''; if (p.server !== undefined) try { server = address(String(p.server)); } catch (e) { problem = `The team server in the rules of your company is wrong: ${e.message}`; }
  return { blocked: !!problem || ('internet' in p && p.internet !== true), server, problem };
}
export const online = () => !company().blocked && !settings.offline;
export const OFF = 'Internet access is blocked in Patchling Code.';
export const needOnline = () => { if (!online()) throw new Error(company().blocked ? `${OFF} Your company set this.` : `${OFF} You can allow it on the Models page.`); };
export const state = () => { const c = company(); return { blocked: c.blocked || !!settings.offline, locked: c.blocked, server: c.server, problem: c.problem || '' }; };
export function block(on) { if (!on && company().blocked) throw new Error('Your company blocks the internet here, so this cannot be changed in the app.'); saveSettings({ offline: !!on }); settle(); }

// What the sandbox and the connection to a server ask.
guard.online = online;
allow.server = (url) => { const c = company(); if (c.problem) throw Object.assign(new Error(c.problem), { broken: true }); if (c.server && c.server !== url) throw Object.assign(new Error(`Your company only allows the team server ${c.server}.`), { broken: true }); };
// What was already running with internet ends when it is blocked. Git and GitHub add themselves here.
export const leaving = new Set();
let was = true; export function settle() { const now = online(); if (was && !now) { closeAll(); stopOnline(); closeOnline(); cancelDownload(); for (const end of leaving) end(); } was = now; }
setInterval(settle, 2000).unref();
