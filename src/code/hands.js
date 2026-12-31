import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Lets a chat use an app on this Mac, through a small helper program (mac/hands). The helper reads the names of what a
// window shows and uses its controls, so a model without eyes can do it. It works while the app stays in the background.
// What is allowed is decided here: which apps, and what the person is asked about first.

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const program = () => process.env.PATCHLING_HANDS_PROGRAM || path.join(HERE, '../../../../Helpers/Patchling Hands.app/Contents/MacOS/hands');
// The helper as the person sees it in Finder. macOS does not always put it in its list, so they may have to drag it there.
export const helperApp = () => program().replace(/\/Contents\/MacOS\/[^/]+$/, '');
export const there = () => process.platform === 'darwin' && fs.existsSync(program());

// Apps it can never use, because they could run something outside the sandbox, answer the questions meant for the person,
// or show passwords and money.
const list = (s) => s.trim().split(/\s+/);
const SHELLS = new Set(list(`com.apple.Terminal com.googlecode.iterm2 dev.warp.Warp-Stable com.mitchellh.ghostty net.kovidgoyal.kitty org.alacritty io.alacritty com.github.wez.wezterm co.zeit.hyper
  com.apple.finder com.apple.ScriptEditor2 com.apple.Automator com.apple.shortcuts com.apple.ActivityMonitor com.apple.DiskUtility com.apple.Console com.raycast.macos com.runningwithcrayons.Alfred com.microsoft.VSCode com.todesktop.230313mzl4w4u92 dev.zed.Zed com.sublimetext.4 com.jetbrains.intellij com.jetbrains.pycharm`));
const OURS = new Set(list('local.patchling local.patchling.code local.patchling.codetest local.patchling.hands com.anthropic.claudefordesktop com.openai.chat com.openai.codex'));
const SECRET = /^(com\.apple\.(systempreferences|SystemSettings|Passwords|keychainaccess|loginwindow|SecurityAgent|wallet)|com\.1password\.|com\.agilebits\.|com\.bitwarden\.|com\.lastpass\.|com\.dashlane\.|org\.keepassxc\.|com\.apple\.stocks)/i;
export function never(app) {
  if (OURS.has(app.id)) return `${app.name} asks the person before things happen, so it can only be used by the person.`;
  if (SHELLS.has(app.id) || /developer-tools/.test(app.kind)) return `${app.name} can run things outside the sandbox, so it can only be used by the person. Use the run tool for commands.`;
  if (SECRET.test(app.id) || /finance/.test(app.kind)) return `${app.name} holds passwords, settings or money, so it can only be used by the person.`;
  return app.id ? '' : 'That app does not say who it is, so it can only be used by the person.';
}

// What cannot be taken back, or reaches other people, is asked about each time, whatever was allowed before.
const FINAL = /\b(send|reply|post|publish|submit|tweet|share|invite|buy|purchase|pay|order|check ?out|subscribe|book|confirm|transfer|donate|delete|remove|erase|trash|bin|discard|empty|reset|clear (all|history|data|everything|chat)|revert|overwrite|replace|don.?t save|sign (out|in|up)|log ?(out|in)|install|uninstall|allow|accept|agree|authori[sz]e|unlock|call|join|quit|close|shut ?down|restart|print|move to|run|eject)\b/i;
const TALK = /^(com\.apple\.(MobileSMS|mail|FaceTime|Safari)|com\.tinyspeck\.|com\.hnc\.Discord|net\.whatsapp\.|ru\.keepcoder\.|org\.whispersystems\.|com\.microsoft\.(teams|Outlook|edgemac)|us\.zoom\.|com\.google\.Chrome|org\.mozilla\.|company\.thebrowser\.|com\.brave\.|com\.operasoftware\.|com\.vivaldi\.|org\.chromium\.|com\.kagi\.)/i;
export function serious(a, app, item, items = {}) {
  const inDialog = Object.values(items).some((i) => i.dialog);
  if (a.do === 'click') {
    if (!item || item.cancel || ['AXTextField', 'AXTextArea', 'AXComboBox'].includes(item.role)) return '';
    if (!item.label) return item.role === 'AXRow' ? '' : 'Press a button without a name';
    return FINAL.test(item.label) || (item.dialog && item.role === 'AXButton') ? `Press “${item.label}”` : '';
  }
  if (a.do === 'menu') { const last = String(a.text || '').split('>').at(-1).trim(); return String(a.text).includes('>') && FINAL.test(last) ? `Choose “${last}”` : ''; }
  if (a.do === 'key') {
    const k = String(a.text || '').toLowerCase().replace(/\s/g, ''), enter = /(^|\+)(return|enter)$/.test(k);
    if (enter && (k.includes('+') || inDialog || TALK.test(app.id) || /social-networking/.test(app.kind))) return `Press ${a.text}`;
    if (/^(cmd|command)(\+\w+)*\+(q|w|delete|backspace|p|r)$/.test(k)) return `Press ${a.text}`;
  }
  return '';
}

// ---- The helper program

let p = null, n = 0, waiting = new Map();
export function hands(q, ms = 20000) {
  if (!there()) return Promise.reject(new Error('Apps can only be used from the Patchling Code app.'));
  if (!p) {
    const me = p = spawn(program(), [], { stdio: ['pipe', 'pipe', 'ignore'], env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, ...(process.env.PATCHLING_HANDS_PROGRAM && { PATCHLING_HOME: process.env.PATCHLING_HOME }) } });
    readline.createInterface({ input: me.stdout }).on('line', (l) => { let r; try { r = JSON.parse(l); } catch { return; } const w = waiting.get(r.n); if (!w) return; waiting.delete(r.n); r.error ? w.no(new Error(r.error)) : w.ok(r); });
    const gone = () => { if (p === me) p = null; for (const [k, w] of [...waiting]) if (w.of === me) { waiting.delete(k); w.no(new Error('The helper that uses apps stopped. Look again.')); } }; me.on('exit', gone).on('error', gone); me.stdin.on('error', () => {});
  }
  const id = ++n, of = p; return new Promise((ok, no) => {
    const t = setTimeout(() => { waiting.delete(id); if (p === of) p = null; of.kill('SIGKILL'); no(new Error('The app did not answer in time.')); }, ms); const end = (f) => (x) => { clearTimeout(t); f(x); };
    waiting.set(id, { ok: end(ok), no: end(no), of }); of.stdin.write(JSON.stringify({ ...q, n: id }) + '\n');
  });
}
export const release = () => { const was = p; p = null; was?.stdin.end(); };
export const may = async (ask = false) => (there() ? (await hands({ do: 'may', ask })).may : false);
export const maySee = async (ask = false) => (there() ? (await hands({ do: 'maysee', ask })).may : false); // a right of its own in macOS

// A program with a window runs next to the person's other apps. When whoever started this engine may control the Mac or
// see the screen, macOS gives that program the same right, and it could follow what is typed. Then no window is opened.
const RIGHTS = `ObjC.import('CoreGraphics'); ObjC.import('ApplicationServices'); ${['AXIsProcessTrusted', 'CGPreflightListenEventAccess', 'CGPreflightScreenCaptureAccess'].map((f) => `ObjC.bindFunction('${f}', ['bool', []]);`).join(' ')} [$.AXIsProcessTrusted(), $.CGPreflightListenEventAccess(), $.CGPreflightScreenCaptureAccess()].map(Number).join('')`;
// Only a clear "none of the three" counts as safe.
export const borrowed = { check: () => new Promise((ok) => execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', RIGHTS], { timeout: 20000 }, (e, out) => ok(e || String(out).trim() !== '000'))) };

// ---- What the model reads

export function picture(app, r, was, path = 'File') {
  const now = r.lines, head = `${app.name}${r.window ? `, window “${r.window}”` : r.window === null ? ', no window is open' : ''}`;
  if (r.menu) return `The menu has: ${r.menu.join(', ')}. Choose one with menu, such as ${path.trim()} > ${(r.menu.find((x) => !x.endsWith(' (greyed out)')) || r.menu[0] || 'New').replace(' (greyed out)', '')}.`;
  if (was && was.window === r.window) {
    const count = (l) => l.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map()), a = count(was.lines), b = count(now), fresh = now.filter((x) => !a.has(x)), gone = was.lines.filter((x) => !b.has(x));
    if (!fresh.length && !gone.length) return `${head}\nNothing changed in the window.`;
    if (fresh.length + gone.length < now.length * 0.6) return `${head}\nThis is new or different:\n${fresh.join('\n') || '(nothing)'}${gone.length ? `\nThis is gone:\n${gone.join('\n')}` : ''}\nThe rest is as before, with the same numbers.`;
  }
  return `${head}\n${r.menus?.length ? `Menus: ${r.menus.join(', ')}\n` : ''}${now.join('\n') || '(nothing that can be read)'}`;
}
