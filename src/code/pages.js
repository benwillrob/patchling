import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runIn } from '../sandbox.js';
import { clip } from '../tools.js';

// Opens a web page of the project the way a person would, and gives back a picture, its words and what it complained about.
// Chrome does it without a window, with an empty profile, inside the sandbox: no internet, and it can change nothing.
export const CHROME = process.env.PATCHLING_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const canOpen = () => !!CHROME && fs.existsSync(CHROME);
const LOCAL = /^(?:http:\/\/)?((?:localhost|127\.0\.0\.1|\[::1\]):\d+(?:[/?#].*)?|localhost(?:[/?#].*)?)$/i;
export const isPage = (what) => /\.html?$/i.test(what) || LOCAL.test(what);
export const pageOf = (what, real) => (real ? pathToFileURL(real).href : `http://${what.match(LOCAL)[1]}`);
export const FLAGS = '--headless --no-sandbox --disable-gpu --no-first-run --no-default-browser-check --disable-background-networking --disable-component-update --disable-sync --disable-extensions --disable-breakpad --use-mock-keychain --password-store=basic --hide-scrollbars --window-size=1200,800';
const words = (html) => html.replace(/<(script|style|head|svg)\b[^]*?<\/\1>/gi, ' ').replace(/<!--[^]*?-->/g, ' ').replace(/<\/?(?:p|div|h\d|li|tr|br|section|button|label|header|footer|main|nav|ul|ol|table)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&(lt|gt|quot|nbsp|amp);/g, (_, n) => ({ lt: '<', gt: '>', quot: '"', nbsp: ' ', amp: '&' })[n]).replace(/[ \t]+/g, ' ').replace(/ ?\n[\s]*/g, '\n').trim();
export async function openPage(repo, tmp, url, { signal, hide } = {}) {
  fs.mkdirSync(tmp, { recursive: true }); const dir = fs.mkdtempSync(path.join(fs.realpathSync(tmp), 'page-')), shot = path.join(dir, 'see.png');
  try {
    const r = await runIn(repo, tmp, `"$CHROME" ${FLAGS} --enable-logging=stderr --virtual-time-budget=5000 --user-data-dir="$DIR/profile" --screenshot="$DIR/see.png" --dump-dom "$PAGE"`, { write: false, local: true, browser: true, timeout: 30000, signal, hide, extra: { CHROME, DIR: dir, PAGE: url, TMPDIR: `${dir}/` } });
    if (r.aborted) throw new Error('stopped');
    const said = [...r.out.matchAll(/:CONSOLE[:(]\d+\)?\] "([^]*?)", source: (\S*) \((\d+)\)/g)].map(([, text, from, line]) => `${text}${from ? ` (${from.split('/').at(-1) || from}:${line})` : ''}`);
    const html = r.stdout || '', dead = /id="main-frame-error"|class="neterror"/.test(html); if (dead || !fs.existsSync(shot)) throw new Error((dead || url.startsWith('http')) && !r.timedOut ? 'The page did not open. If it needs a server, start that first with run and background set to true.' : `The page could not be opened.${r.timedOut ? ' It took more than 30 seconds.' : ''}`);
    return { png: fs.readFileSync(shot).toString('base64'), said: clip([...new Set(said)].join('\n'), 2500), text: clip(words(html), 2500) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
