import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import { settings, saveSettings } from './config.js';
import { afterAwake } from './awake.js';

// A model on a team's own server instead of on this Mac. The server speaks the OpenAI format, as vLLM, SGLang and
// llama.cpp all do. Such a model is called "server:NAME" wherever a local one has its path.
const MARK = 'server:', REPLY = 5000, MOST = 131072; // tokens kept free for the answer, as for a local model, and the longest a chat gets, because all share the server's memory
export const allow = { server: () => {} }; // Patchling Code asks its rules here, see policy.js
export const isRemote = (model) => String(model || '').startsWith(MARK);
export const idOf = (name) => MARK + name;
export const roomOf = () => Math.max(4000, (settings.server?.context || 32000) - REPLY);

// Code and the key travel to this address, so it has to be encrypted. Only this Mac itself is excepted, for an SSH tunnel.
export function address(text) {
  let u; try { u = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`); } catch { throw new Error('That is not an address. It looks like https://ai.company.com.'); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))) throw new Error('The address has to start with https://, or your code would travel unencrypted.');
  if (u.username || u.password || u.search || u.hash) throw new Error('Give only the address, and the key after it.');
  return u.href.replace(/\/+$/, '').replace(/\/v1$/, '');
}
// Companies often sign their own certificates and put theirs in the keychain of each Mac. Node only looks there when asked.
let trusted; const certificates = () => (trusted ??= tls.getCACertificates ? [...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])] : undefined);

const sleep = (ms, signal) => new Promise((ok) => { const t = setTimeout(end, ms); function end() { clearTimeout(t); signal?.removeEventListener('abort', end); ok(); } signal?.addEventListener('abort', end); });
const wrong = (text, more) => Object.assign(new Error(text), more);
const PLAIN = { ECONNREFUSED: 'nothing answers there', ENOTFOUND: 'that address does not exist, or needs the company network or VPN', EHOSTUNREACH: 'it cannot be reached. Is the company network or VPN on?', ETIMEDOUT: 'it does not answer. Is the company network or VPN on?', ECONNRESET: 'the connection broke off' };
function explain(e) {
  if (/CERT|SELF_SIGNED|UNABLE_TO|ERR_TLS/.test(e.code || '')) return wrong(`The team server's certificate is not trusted on this Mac (${e.code}). Ask whoever runs it for the company certificate.`, { broken: true });
  return PLAIN[e.code] ? wrong(`Could not reach the team server: ${PLAIN[e.code]}.`, { later: e.code !== 'ENOTFOUND' }) : e;
}
function refused(status, text) {
  let said = text; try { const j = JSON.parse(text); said = j.error?.message || j.message || j.detail || text; } catch {}
  said = String(typeof said === 'string' ? said : JSON.stringify(said)).slice(0, 300);
  if (status === 401 || status === 403) return wrong('The team server did not accept your key. Ask whoever runs it for a new one.', { broken: true });
  if (status === 404) return wrong(`The team server does not have that model or address: ${said}`, { broken: true });
  if (status === 429 || status === 502 || status === 503 || status === 504) return wrong('The team server is busy or restarting.', { later: true });
  if (status >= 300 && status < 400) return wrong('The team server sends you to another address. Use that address instead.', { broken: true }); // never followed, because the key would go along
  if (/context length|context size|maximum.{0,40}tokens|too long/i.test(said)) return wrong('The chat got too long for the team server.', { memory: true }); // it gets shortened, and tried again
  return wrong(`The team server said: ${said || `error ${status}`}`, { status });
}

// Plain http rather than fetch, as for a local model: with many people waiting, the first word can take minutes.
function call(server, path, body, { signal, gather, onDelta, wait = 10 * 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(server.url + path), secure = u.protocol === 'https:', fail = (e) => reject(signal?.aborted ? new Error('stopped') : explain(e));
    const req = (secure ? https : http).request(u, { method: body ? 'POST' : 'GET', signal, ...(secure && { ca: certificates() }), headers: { ...(body && { 'content-type': 'application/json' }), ...(server.key && { authorization: `Bearer ${server.key}` }) } }, (res) => {
      if (res.statusCode === 200 && gather && /event-stream/.test(res.headers['content-type'] || '')) return void gather(res, onDelta).then(resolve, fail);
      let s = ''; res.setEncoding('utf8').on('data', (d) => (s += d)).on('error', fail).on('end', () => {
        if (res.statusCode !== 200) return reject(refused(res.statusCode, s));
        try { resolve(JSON.parse(s)); } catch { reject(new Error('That address answers, but not as a model server.')); }
      });
    });
    const cancel = afterAwake(wait, () => req.destroy(new Error('The team server took too long.'))); req.on('close', cancel);
    req.on('error', fail); req.end(body && JSON.stringify(body));
  });
}

// Asks a server what it runs, and tries what a chat needs, so a wrong setup shows now and not in the middle of the work.
const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAE0lEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC';
export async function inspect(url, key = '', want = '') {
  const server = { url: address(url), key }; allow.server(server.url); const all = (await call(server, '/v1/models', null, { wait: 20000 })).data;
  if (!Array.isArray(all) || !all.length) throw new Error('That server has no model running.');
  const names = all.map((m) => m.id), m = want ? all.find((x) => x.id === want) : all.length === 1 && all[0]; if (!m) throw wrong(`Say which model, after the key. It has: ${names.join(', ')}.`, { names });
  const ask = (more) => call(server, '/v1/chat/completions', { model: m.id, max_tokens: 600, temperature: 0, ...more }, { wait: 120000 });
  const tool = { type: 'function', function: { name: 'read_file', description: 'Read a file.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } };
  const r = await ask({ messages: [{ role: 'user', content: 'Read the file notes.txt with the tool.' }], tools: [tool] });
  if (!r.choices?.[0]?.message?.tool_calls?.length) throw new Error(`${m.id} answers, but it did not use a tool, so it cannot work on code. On vLLM, start it with --enable-auto-tool-choice and the --tool-call-parser for this model.`);
  const sees = await ask({ max_tokens: 5, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${DOT}` } }, { type: 'text', text: 'What colour is this?' }] }] }).then(() => true, () => false);
  return { ...server, name: m.id, context: Math.min(MOST, m.max_model_len || m.meta?.n_ctx || 32000), sees };
}

export async function join(url, key, want) {
  const s = await inspect(url, key, want); saveSettings({ server: s }); pickRemote(); return s;
}
export function pickRemote() { const s = settings.server; if (!s) throw new Error('No team server is set up.'); allow.server(s.url); saveSettings({ ...(!isRemote(settings.model) && { before: { model: settings.model, modelName: settings.modelName } }), model: idOf(s.name), modelName: `${s.name} (team server)` }); }
export function leave() { saveSettings({ ...(isRemote(settings.model) && { model: settings.before?.model || '', modelName: settings.before?.modelName || '' }), server: null, before: null }); }

const plain = new Set(); // models that do not know the setting for thinking
export async function remoteChat(messages, tools, { signal, maxTokens, think, model, onDelta, choice, temperature, seed }, gather) {
  const server = settings.server, name = model.slice(MARK.length); if (!server?.url) throw wrong('No team server is set up. Add one with /server.', { broken: true }); allow.server(server.url);
  // Newer servers call a message's thinking "reasoning", older ones "reasoning_content".
  const sent = messages.map((m) => (m.reasoning_content ? { ...m, reasoning: m.reasoning_content } : m));
  const send = () => call(server, '/v1/chat/completions', { model: name, messages: sent, ...(tools?.length && { tools, ...(choice && { tool_choice: choice }) }), max_tokens: maxTokens, temperature, seed, top_p: 0.95, top_k: 20,
    ...(!plain.has(name) && { chat_template_kwargs: { enable_thinking: think }, ...(!think && { reasoning_effort: 'none' }) }), ...(onDelta && { stream: true, stream_options: { include_usage: true } }) }, { signal, gather, onDelta });
  for (let i = 0; ; i++) {
    if (signal?.aborted) throw new Error('stopped');
    try { const r = await send(); if (!r.choices?.length) throw new Error('The team server gave no answer.'); return r; } catch (e) {
      if (signal?.aborted) throw new Error('stopped');
      if (e.status === 400 && !plain.has(name) && /reasoning|thinking|chat_template/i.test(e.message)) { plain.add(name); continue; }
      if (!e.later || i >= 5) throw e;
      await sleep(Math.min(30000, 1000 * 2 ** i) * (0.5 + Math.random()) * pace.of, signal); // not everyone at the same moment
    }
  }
}
export const pace = { of: 1 }; // the tests do not wait that long
