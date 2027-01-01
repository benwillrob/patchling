import http from 'node:http';
import crypto from 'node:crypto';
import { modelPath, settings } from '../config.js';
import { isRemote } from '../remote.js';
import { chats } from './chat.js';
import { answer } from './eyes.js';
import { learned } from './room.js';
import { trials } from './trials.js';

// Lets an accessory use the model this app uses, in the OpenAI format. It is only open while an accessory runs, only on this
// Mac, and only to who has the key, which is new each time. It gives answers and nothing else: no chats, files or settings.
const MOST = 2e7, REPLY = 5000; // letters in one question, and tokens in one answer, for which model.js keeps room
export const pace = { ping: 10000, look: 300 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (typeof p?.text === 'string' ? p.text : p?.type ? `[${p.type}, which this model cannot see]` : '')).join('\n') : c == null ? '' : JSON.stringify(c));
const valid = (s) => { try { return typeof JSON.parse(s) === 'object'; } catch { return false; } };

// The chat formats of small models are strict: one system message at the start, no two messages of the person in a row,
// and arguments that can be read.
export function plain(messages) {
  const out = [];
  for (const m of messages) {
    const system = ['system', 'developer'].includes(m?.role), role = system ? (out.length && out.some((x) => x.role !== 'system') ? 'user' : 'system') : m?.role; if (!['system', 'user', 'assistant', 'tool'].includes(role)) continue;
    const content = text(m.content), last = out.at(-1);
    if (role !== 'assistant' && role !== 'tool' && last?.role === role) { last.content += `\n\n${content}`; continue; }
    out.push({ role, content, ...(role === 'tool' && { tool_call_id: String(m.tool_call_id || '') }), ...(role === 'assistant' && m.tool_calls?.length && { tool_calls: m.tool_calls.map((k) => ({ id: String(k.id || ''), type: 'function', function: { name: String(k.function?.name || ''), arguments: valid(k.function?.arguments) ? k.function.arguments : '{}' } })) }) });
  }
  return out;
}

// Chats in this app go first, and a test of models is left alone. A team server answers more than one at once.
const taken = () => trials.running || (!isRemote(modelPath()) && [...chats.values()].some((c) => c.live.busy && !c.live.pending));
let line = Promise.resolve();
async function turn(signal, work) {
  const before = line; let done; line = new Promise((r) => { done = r; });
  try { await before; while (taken()) { if (signal.aborted) throw new Error('stopped'); await wait(pace.look); } if (signal.aborted) throw new Error('stopped'); return await work(); } finally { done(); }
}

export function openDoor() {
  const key = crypto.randomBytes(24).toString('hex'), want = Buffer.from(`Bearer ${key}`), live = new Set(); let port = 0;
  const allowed = (h) => { const x = Buffer.from(String(h || '')); return x.length === want.length && crypto.timingSafeEqual(x, want); };
  const server = http.createServer(async (q, r) => {
    const json = (code, body) => { if (r.destroyed) return; r.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); r.end(JSON.stringify(body)); }, no = (code, message) => json(code, { error: { message, type: 'patchling' } });
    if (q.headers.host !== `127.0.0.1:${port}`) return no(403, 'Not allowed.'); if (!allowed(q.headers.authorization)) return no(401, 'Wrong key.');
    if (q.method === 'GET' && q.url === '/v1/models') return json(200, { object: 'list', data: [{ id: 'local', object: 'model', owned_by: 'patchling' }] });
    if (q.method !== 'POST' || q.url !== '/v1/chat/completions') return no(404, 'Not found.');
    const stop = new AbortController(); live.add(stop); r.on('close', () => { if (!r.writableFinished) stop.abort(); }); let ping;
    try {
      let s = '', b; q.setEncoding('utf8'); for await (const d of q) { s += d; if (s.length > MOST) return no(413, 'That is too long.'); }
      try { b = JSON.parse(s); } catch { return no(400, 'That is not JSON.'); } if (!Array.isArray(b?.messages) || !b.messages.length) return no(400, 'There are no messages.');
      const id = `chatcmpl-${crypto.randomUUID()}`, created = Math.floor(Date.now() / 1000), about = { id, created, model: 'local' }, send = (o) => { if (!r.destroyed) r.write(`data: ${JSON.stringify(o)}\n\n`); }, chunk = (delta, finish_reason = null) => send({ ...about, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] });
      // Waiting for a turn, loading and reading can take minutes, and the other side must not think that nobody is there.
      if (b.stream) { r.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); chunk({ role: 'assistant', content: '' }); ping = setInterval(() => r.write(': still working\n\n'), pace.ping); }
      const tools = b.tool_choice === 'none' || !Array.isArray(b.tools) || !b.tools.length ? undefined : b.tools, most = +(b.max_completion_tokens ?? b.max_tokens) || REPLY; let said = '';
      const a = await turn(stop.signal, () => answer(plain(b.messages), tools, { signal: stop.signal, model: modelPath(), maxTokens: Math.min(REPLY, Math.max(1, most)), think: settings.think !== false, choice: b.tool_choice === 'required' ? 'required' : '', onDelta: (d) => { if (d.text) { said += d.text; if (b.stream) chunk({ content: d.text }); } } }));
      learned(modelPath());
      const { content, tool_calls: calls } = a.message, finish = calls?.length ? 'tool_calls' : a.finish || 'stop', usage = { ...a.usage, total_tokens: (a.usage.prompt_tokens || 0) + (a.usage.completion_tokens || 0) };
      if (!b.stream) return json(200, { ...about, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: content || '', ...(calls?.length && { tool_calls: calls }) }, finish_reason: finish }], usage });
      if (!said && content) chunk({ content }); if (calls?.length) chunk({ tool_calls: calls.map((c, index) => ({ index, ...c })) }); chunk({}, finish);
      send({ ...about, object: 'chat.completion.chunk', choices: [], usage }); r.end('data: [DONE]\n\n');
    } catch (e) { if (r.headersSent) { if (!r.destroyed) r.end(`data: ${JSON.stringify({ error: { message: e.message, type: 'patchling' } })}\n\n`); } else no(e.memory ? 400 : 503, e.message); } finally { clearInterval(ping); live.delete(stop); }
  });
  return new Promise((ok, fail) => server.on('error', fail).listen(0, '127.0.0.1', () => { port = server.address().port; ok({ port, key, busy: () => live.size > 0, close: () => { for (const s of live) s.abort(); server.close(); server.closeAllConnections(); } }); }));
}
