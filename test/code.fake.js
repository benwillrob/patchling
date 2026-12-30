// A scripted model in place of a real one, for the tests of Patchling Code.
import './code.env.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { HOME, settings } from '../src/config.js';
import { unload } from '../src/model.js';
import * as C from '../src/code/chat.js';

export const bin = path.join(HOME, `bin-${process.pid}`); fs.mkdirSync(bin, { recursive: true }); // its own for each test file, because they run at the same time
fs.writeFileSync(path.join(bin, 'fake.gguf'), 'x');
// Streams the next answer of plan.json, a few letters at a time, and writes down what it was sent.
fs.writeFileSync(path.join(bin, 'llama-server'), `#!/usr/bin/env node
const http = require('http'), fs = require('fs'), port = process.argv[process.argv.indexOf('--port') + 1]; fs.appendFileSync(__dirname + '/started.log', process.argv.slice(2).join(' ') + '\\n');
http.createServer((q, r) => { let s = ''; q.on('data', (d) => s += d).on('end', async () => {
  if (q.url !== '/v1/chat/completions') return r.end('{}');
  const plan = JSON.parse(fs.readFileSync(__dirname + '/plan.json', 'utf8'));
  const level = (JSON.parse(s).chat_template_kwargs || {}).reasoning_effort; if (fs.existsSync(__dirname + '/picky') && level && level !== 'low') { r.statusCode = 500; return r.end('{"error":{"message":"Unexpected reasoning effort ' + level + '"}}'); }
  for (const m of JSON.parse(s).messages) for (const k of m.tool_calls || []) try { JSON.parse(k.function.arguments); } catch { r.statusCode = 500; return r.end('{"error":{"code":500,"message":"Failed to parse tool call arguments as JSON"}}'); } // as llama.cpp does
  // Most tests are not about trying changed code. When reminded of it, the model repeats itself there, and that is not written down.
  const again = /have not tried it since/.test(JSON.parse(s).messages.at(-1).content) && !(plan[0] || {}).tried, a = again ? { say: global.last } : plan.shift() || { say: 'Nothing left to say.' }; global.last = a.say;
  if (!again) { fs.writeFileSync(__dirname + '/plan.json', JSON.stringify(plan)); fs.appendFileSync(__dirname + '/asked.log', s + '\\n'); }
  if (!JSON.parse(s).stream) { if (a.wait) await new Promise((k) => setTimeout(k, a.wait)); return r.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: a.say || '' }, finish_reason: 'stop' }], usage: { prompt_tokens: 500, completion_tokens: 20 } })); }
  r.writeHead(200, { 'content-type': 'text/event-stream' });
  const out = (delta, finish = null) => r.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] }) + '\\n\\n');
  if (a.wait) await new Promise((k) => setTimeout(k, a.wait));
  if (a.thought) out({ reasoning_content: a.thought }); if (a.thought && a.wait) await new Promise((k) => setTimeout(k, a.wait));
  for (const p of (a.say || '').match(/[^]{1,7}/g) || []) { out({ content: p }); if (a.slow) await new Promise((k) => setTimeout(k, 50)); if (r.destroyed) return; }
  (a.calls || []).forEach(([name, args], index) => { const j = typeof args === 'string' ? args : JSON.stringify(args); out({ tool_calls: [{ index, id: 'c' + index + Date.now(), function: { name, arguments: '' } }] }); for (const p of j.match(/[^]{1,40}/g) || []) out({ tool_calls: [{ index, function: { arguments: p } }] }); });
  out({}, a.finish || (a.calls ? 'tool_calls' : 'stop')); r.write('data: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: a.read || 200, completion_tokens: 20 } }) + '\\n\\ndata: [DONE]\\n\\n'); r.end();
}); }).listen(port, '127.0.0.1');
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`; Object.assign(settings, { model: path.join(bin, 'fake.gguf'), memoryCapGB: 8, maxSteps: 30 });
export const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'patchling-code-')));
test.after(() => { unload(); fs.rmSync(temp, { recursive: true, force: true }); });

export const FILES = { 'package.json': '{"type":"module","scripts":{"test":"node check.js"}}', 'sum.js': 'export function sum(a, b) {\n  return a - b;\n}\n', 'check.js': "import { sum } from './sum.js';\nif (sum(2, 2) !== 4) { console.log('wrong: ' + sum(2, 2)); process.exit(1); }\nconsole.log('all good');\n" };
export function project(name, files = FILES, git = true) {
  const dir = path.join(temp, name); for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); }
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (git) { g('init', '-q'); g('config', 'user.name', 'a'); g('config', 'user.email', 'a@example.com'); g('add', '.'); g('commit', '-qm', 'one'); }
  return { dir, g, read: (f) => fs.readFileSync(path.join(dir, f), 'utf8') };
}
export const plan = (...answers) => { fs.writeFileSync(path.join(bin, 'plan.json'), JSON.stringify(answers)); fs.writeFileSync(path.join(bin, 'asked.log'), ''); };
export const asked = () => fs.readFileSync(path.join(bin, 'asked.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
export const told = () => asked().at(-1).messages.at(-1).content;
// Sends a message and waits. `reply` answers each question the app asks the person.
export async function talk(c, text, reply = () => 'yes') {
  const questions = []; C.send(c.id, text);
  while (c.live.busy) { const p = c.live.pending; if (p) { questions.push(p.shown); const a = reply(p.shown); if (a.startsWith('say:')) C.send(c.id, a.slice(4)); else if (a.startsWith('pick:')) C.answer(c.id, p.shown.id, 'yes', a.slice(5)); else C.answer(c.id, p.shown.id, a); } await new Promise((r) => setTimeout(r, 15)); }
  return questions;
}
export const FIX = ['edit_file', { path: 'sum.js', old_text: '  return a - b;', new_text: '  return a + b;' }];
export const kinds = (c) => c.items.map((i) => `${i.kind}${i.state ? ':' + i.state : ''}`);

