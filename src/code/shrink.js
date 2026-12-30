// Makes a chat shorter by rule, without asking the model. Old tool results take the most room and matter least, so they
// go first: those a later result replaced, then the oldest. What stays says what was there, and how a command ended.
import { sizeOf } from '../memory.js';

const GONE = '[Removed to make room', LEAST = 300;
const args = (k) => { try { return JSON.parse(k.function.arguments) || {}; } catch { return {}; } };
// Every tool result, with the call it belongs to.
export function results(messages) {
  const calls = new Map(), out = [];
  messages.forEach((m, i) => { for (const k of m.tool_calls || []) calls.set(k.id, k); if (m.role === 'tool') { const k = calls.get(m.tool_call_id); out.push({ i, name: k?.function.name || '', args: k ? args(k) : {}, text: String(m.content || '') }); } });
  return out;
}
// The lines of a command's output worth keeping: what went wrong, and how it ended.
export function digest(text, most = 500) {
  const lines = text.split('\n').map((l) => l.trim().slice(0, 160)).filter(Boolean), keep = new Set();
  lines.forEach((l, i) => { if (keep.size < 4 && /error|fail|not ok|exception|✖|✗|wrong|panic|assert/i.test(l)) keep.add(i); }); for (let i = Math.max(0, lines.length - 3); i < lines.length; i++) keep.add(i);
  return [...keep].sort((a, b) => a - b).map((i) => lines[i]).join('\n').slice(0, most);
}
// The same question asked again later: its newer answer is the one that counts. A read always shows the same number of lines.
const from = (a) => Math.max(1, Number(a.start_line) || 1);
const covers = (later, r) => later.name === r.name && !/^Error/.test(later.text) && (r.name === 'read_file' ? later.args.path === r.args.path && from(later.args) === from(r.args) : ['search', 'show_code', 'run'].includes(r.name) && JSON.stringify(later.args) === JSON.stringify(r.args));
function left(r, replaced) {
  const what = [r.name, r.args.path || r.args.pattern || r.args.command || r.args.name || r.args.url || r.args.question || ''].filter(Boolean).join(' ').slice(0, 160), lines = r.name === 'read_file' ? ` from line ${from(r.args)}` : '';
  if (replaced) return `${GONE}: ${what}${lines}. A newer result is further down.]`;
  return r.name === 'run' ? `${GONE}: ${what}. The lines that matter:]\n${digest(r.text)}` : `${GONE}: ${what}${lines}. Look again if you need it.]`;
}
// Shortens `messages` until `fits`, and says whether it did. The newest results stay, up to `recent` tokens of them and at least one.
export function trim(messages, recent, fits) {
  const all = results(messages); let room = recent; const safe = new Set();
  for (const r of [...all].reverse()) { room -= sizeOf([messages[r.i]]); if (safe.size && room < 0) break; safe.add(r.i); }
  const old = all.filter((r) => !safe.has(r.i) && r.text.length > LEAST && !r.text.startsWith(GONE)), put = (r, replaced) => { const text = left(r, replaced); if (text.length < r.text.length) messages[r.i] = { ...messages[r.i], content: text }; };
  const twice = old.filter((r) => all.some((l) => l.i > r.i && !l.text.startsWith(GONE) && covers(l, r))); for (const r of twice) put(r, true);
  messages.forEach((m, i) => { if (m.reasoning_content && i < messages.length - 4) { const { reasoning_content, ...rest } = m; messages[i] = rest; } });
  // A little at a time would make the model read the whole chat again after every step, so `fits` asks for a good deal of room at once.
  for (const r of old) { if (fits()) return true; if (!twice.includes(r)) put(r, false); }
  return fits();
}
// The newest messages, word for word, to go on from after the rest became notes. They start with an answer of the model.
export function tail(messages, most) {
  let from = messages.length, size = 0;
  for (let i = messages.length - 1; i > 1; i--) { size += sizeOf([messages[i]]); if (size > most) break; if (messages[i].role === 'assistant') from = i; }
  return messages.slice(from);
}
const MARK = 'Your notes from before:\n', END = '\n\n[End of your notes.]';
export const pack = (notes) => `${MARK}${notes || 'None.'}${END}`;
export function unpack(messages) { const t = String(messages[1]?.content || ''), a = t.lastIndexOf(MARK), b = t.indexOf(END, a); const n = a < 0 || b < 0 ? '' : t.slice(a + MARK.length, b); return n === 'None.' ? '' : n; }
// What the app knows for certain, so that it does not depend on what the model remembered to write down.
export function facts(messages, said) {
  const runs = new Map(); for (const r of results(messages)) if (r.name === 'run' && r.args.command) { runs.delete(r.args.command); runs.set(r.args.command, r.text.startsWith(GONE) ? r.text.slice(r.text.indexOf('\n') + 1) : digest(r.text, 300)); }
  return [said.length && `What the person said, oldest first:\n${said.slice(-8).map((t) => `- ${t.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n')}`, runs.size && `The last commands and how they ended:\n${[...runs].slice(-3).map(([c, t]) => `$ ${c.slice(0, 160)}\n${t.slice(0, 300)}`).join('\n')}`].filter(Boolean).join('\n\n');
}
