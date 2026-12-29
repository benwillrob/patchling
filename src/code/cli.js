#!/usr/bin/env node
// Patchling Code in a terminal. It uses the engine of the open app when there is one, and starts its own otherwise.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HELP = `Patchling Code, a coding assistant that runs on this Mac.

patchling-code [question]         Chat about the project in this folder
  -p, --print                     Answer once and stop. Also reads text piped into it
  -c, --continue                  Go on with the last chat in this folder
  -r, --resume <id>               Go on with a chat by its id, or list the chats without one
      --mode <mode>               ask, edits, plan or auto
      --output-format <format>    text or json, with -p
  -h, --help                      Show this

In a chat, type /help for its commands. Control-C stops an answer, and once more leaves.`;
const args = process.argv.slice(2), o = { words: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i], value = () => (args[i + 1] !== undefined && !args[i + 1].startsWith('-') ? args[++i] : '');
  if (a === '-h' || a === '--help') { console.log(HELP); process.exit(0); }
  else if (a === '-p' || a === '--print') o.print = true; else if (a === '-c' || a === '--continue') o.last = true; else if (a === '-r' || a === '--resume') { o.resume = true; o.id = value(); }
  else if (a === '--mode' || a === '--permission-mode') o.mode = { default: 'ask', acceptEdits: 'edits', bypassPermissions: 'auto' }[args[i + 1]] || args[i + 1], i++; else if (a === '--output-format') o.format = value();
  else if (a.startsWith('-') && a.length > 1) { console.error(`Unknown option ${a}. See patchling-code --help.`); process.exit(2); } else o.words.push(a);
}
if (o.mode && !['ask', 'edits', 'plan', 'auto'].includes(o.mode)) { console.error('--mode is ask, edits, plan or auto.'); process.exit(2); }
const colour = process.stdout.isTTY && !process.env.NO_COLOR, paint = (n) => (s) => (colour ? `\x1b[${n}m${s}\x1b[0m` : s), dim = paint(2), green = paint(32), red = paint(31), yellow = paint(33), bold = paint(1);
// What a model or a file says must not steer the terminal.
const safe = (s) => String(s).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');

const HOME = process.env.PATCHLING_HOME || path.join(os.homedir(), '.patchling-code'), port = +process.env.PATCHLING_CODE_PORT || 4318; let base = `http://127.0.0.1:${port}`, token = '', own = null;
async function call(name, { q, body } = {}) {
  const r = await fetch(`${base}/api/${name}${q ? `?${new URLSearchParams(q)}` : ''}`, { method: body ? 'POST' : 'GET', headers: { 'x-token': token }, ...(body && { body: JSON.stringify(body) }) }), d = await r.json(); if (!r.ok) throw new Error(d.error || 'Something went wrong.'); return d;
}
async function connect() {
  try { token = fs.readFileSync(path.join(HOME, 'token'), 'utf8').trim(); await call('state'); return; } catch {}
  own = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'start.js')], { env: { ...process.env, PATCHLING_PARENT: '1' }, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  await new Promise((ok, no) => { let out = ''; const see = (d) => { out += d; const m = out.match(/(http:\/\/127\.0\.0\.1:\d+)\/#([0-9a-f]{48})/); if (m) { [, base, token] = m; ok(); } }; own.stdout.on('data', see); own.stderr.on('data', see); own.on('exit', () => no(new Error(out.trim() || 'The engine did not start.'))); });
}
const leave = (code = 0) => { own?.stdin.end(); process.exit(code); };

let chat, rl, after = 0, busy = false, seen = new Map(), openLine = false;
const out = (s) => { process.stdout.write(s); openLine = !s.endsWith('\n'); }, line = (s = '') => out(`${openLine ? '\n' : ''}${s}\n`);
const diff = (t) => safe(t).split('\n').map((l) => (/^\s*\d*\s*\+/.test(l) ? green(l) : /^\s*\d*\s*-/.test(l) ? red(l) : dim(l))).join('\n');
function show(i) {
  const had = seen.get(i.i) || { text: '', state: '' }; seen.set(i.i, { text: i.text, state: i.state, done: had.done });
  if (i.kind === 'say') { const t = safe(i.text); if (!had.text && t) line(); out(t.startsWith(safe(had.text)) ? t.slice(safe(had.text).length) : `\n${t}`); return; }
  if (had.done || i.kind === 'user' || i.kind === 'thought') return; const now = seen.get(i.i);
  if (i.kind === 'change') { now.done = true; line(`${bold(safe(i.file))}\n${diff(i.text)}`); }
  else if (i.kind === 'tool') { if (['running', 'asking'].includes(i.state)) return; now.done = true; line(`${i.state === 'done' ? green('✓') : red('✗')} ${dim(safe(i.text.split('\n')[0]))}`); if (['failed'].includes(i.state) || i.name === 'agent' || i.text.startsWith('$')) for (const l of safe(i.result || '').trim().split('\n').slice(-8)) line(dim(`  ${l}`)); }
  else { now.done = true; line(i.kind === 'error' ? red(safe(i.text)) : safe(i.text)); }
}
const input = (q) => new Promise((r) => rl.question(q, r));
async function question(q) {
  line(); line(yellow(bold(safe(q.title)))); if (q.command) line(safe(q.command)); if (q.note) line(dim(safe(q.note)));
  const list = q.kind === 'question' ? q.options || [] : q.kind === 'plan' ? [...q.options, 'Not yet'] : ['Yes', ...(q.always ? [q.always] : []), 'No']; list.forEach((x, i) => line(`  ${i + 1}  ${safe(x)}`));
  const said = (await input(q.kind === 'question' && !list.length ? '> ' : 'Pick a number, or write what to do instead: ')).trim(), n = +said || { y: 1, yes: 1, n: list.length, no: list.length }[said.toLowerCase()], pick = list[n - 1];
  if (!pick && said) return call('send', { body: { id: chat, text: said } });
  const no = !pick || pick === 'No' || pick === 'Not yet'; return call('answer', { body: { id: chat, asked: q.id, allow: no ? 'no' : pick === q.always ? 'always' : 'yes', text: pick || '' } });
}
// Follows the chat until it has nothing more to do.
async function follow({ quiet = false } = {}) {
  busy = true; let s;
  for (;;) {
    s = await call('watch', { q: { id: chat, after } }); after = s.v; if (!quiet) for (const i of s.items) show(i);
    if (s.pending) { if (quiet) await call('answer', { body: { id: chat, asked: s.pending.id, allow: 'no' } }); else await question(s.pending); continue; }
    if (s.chat.status === 'idle') break;
  }
  busy = false; if (!quiet) line(); return s;
}
async function skip() { const s = await call('watch', { q: { id: chat, after: 0 } }); after = s.v; seen = new Map(s.items.map((i) => [i.i, { text: i.text, state: i.state, done: true }])); return s; }

async function main() {
  await connect(); const here = fs.realpathSync(process.cwd()), state = await call('state'), mine = state.chats.filter((c) => { try { return fs.realpathSync(c.folder) === here; } catch { return false; } });
  if (o.resume && !o.id) { console.log(mine.filter((c) => c.title).map((c) => `${c.id}  ${safe(c.title)}`).join('\n') || 'There are no chats in this folder yet.'); return leave(); }
  if (o.id && !state.chats.some((c) => c.id === o.id)) throw new Error(`There is no chat ${o.id}.`);
  chat = o.id || (o.last && mine[0]?.id) || (await call('chat', { body: { folder: here, ...(o.mode && { mode: o.mode }) } })).id; if (o.mode && (o.id || o.last)) await call('mode', { body: { id: chat, mode: o.mode } });
  let text = o.words.join(' '); if (!process.stdin.isTTY && o.print) { let piped = ''; for await (const d of process.stdin) piped += d; if (piped.trim()) text = [text, piped.trim()].filter(Boolean).join('\n\n'); }
  const old = await skip();
  if (o.print) {
    if (!text) throw new Error('Write a question after -p.'); const stop = () => call('stop', { body: { id: chat } }).finally(() => leave(130)); process.on('SIGINT', stop);
    await call('send', { body: { id: chat, text } }); await follow({ quiet: true }); const all = (await call('watch', { q: { id: chat, after: 0 } })).items.slice(old.count), wrong = all.find((i) => i.kind === 'error'), answer = all.findLast((i) => i.kind === 'say' && i.text)?.text || '';
    if (o.format === 'json') console.log(JSON.stringify({ type: 'result', is_error: !!wrong, result: wrong ? wrong.text : answer, session_id: chat, changed: [...new Set(all.filter((i) => i.kind === 'change' && i.state === 'done').map((i) => i.file))] })); else if (wrong) console.error(wrong.text); else console.log(safe(answer));
    return leave(wrong ? 1 : 0);
  }
  rl = readline.createInterface({ input: process.stdin, output: process.stdout, completer: (l) => { const hit = names.filter((n) => n.startsWith(l)); return [l.startsWith('/') ? hit : [], l]; } });
  const names = (await call('commands', { q: { id: chat } })).map((c) => c.name); let gone = false;
  rl.on('SIGINT', () => { if (busy) call('stop', { body: { id: chat } }).catch(() => {}); else { line(); leave(); } }).on('close', () => { gone = true; if (!busy) leave(); });
  line(`${bold('Patchling Code')} ${dim(`${path.basename(here)}, ${safe(state.model.name)}, ${old.chat.mode === 'ask' ? 'asks first' : `mode ${old.chat.mode}`}. /help shows the commands`)}`); if (o.last || o.id) for (const i of old.items.filter((x) => ['user', 'say'].includes(x.kind)).slice(-4)) line(i.kind === 'user' ? bold(`> ${safe(i.text)}`) : safe(i.text));
  for (let first = text; !gone; first = '') {
    const said = first || (await input('\n> ')).trim(); if (!said) continue; if (['/exit', '/quit', 'exit'].includes(said)) return leave();
    try { const r = await call('send', { body: { id: chat, text: said } }); if (r.id && r.id !== chat) { chat = r.id; await skip(); line(dim('A new chat.')); continue; } if (r.draft) line(dim(`Went back to before: ${safe(r.draft)}`)); await follow(); } catch (e) { busy = false; line(red(e.message)); }
  }
}
main().catch((e) => { console.error(e.message); leave(1); });
