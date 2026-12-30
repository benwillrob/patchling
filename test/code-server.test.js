// Patchling Code with the model on a team's server. A small scripted server stands in for vLLM, with a real certificate and key.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import https from 'node:https';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { execFile, execFileSync } from 'node:child_process';
import { bin, project, talk, FIX, temp } from './code.fake.js';
import { settings, modelPath, HOME } from '../src/config.js';
import { stats } from '../src/model.js';
import { address, inspect, join, leave, pace, pickRemote } from '../src/remote.js';
import { budget } from '../src/code/room.js';
import { eyes, lookAt } from '../src/code/eyes.js';
import * as C from '../src/code/chat.js';

pace.of = 0.01;
const KEY = 'sk-team-1', NAME = 'Qwen4-35B', crt = path.join(temp, 'c.pem'), pem = path.join(temp, 'k.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', pem, '-out', crt, '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
// What the server does next, what it was asked, and how many answers it wrote at once.
const now = { plan: [], asked: [], fail: [], tools: true, sees: true, busy: 0, most: 0, hung: 0, slow: 0 };
const answer = async (q, r) => {
  let s = ''; for await (const d of q) s += d; const no = (code, message) => { r.statusCode = code; r.end(JSON.stringify({ error: { message } })); };
  if (q.headers.authorization !== `Bearer ${KEY}`) return no(401, 'Unauthorized');
  if (q.url === '/v1/models') return r.end(JSON.stringify({ data: (now.names || [NAME]).map((id) => ({ id, max_model_len: 65536 })) }));
  if (q.url !== '/v1/chat/completions') return no(404, 'Not Found');
  const b = JSON.parse(s); if (b.model !== NAME) return no(404, `The model ${b.model} does not exist.`);
  if (now.fail.length) { const [code, text] = now.fail.shift(); return no(code, text); }
  now.asked.push(b);
  if (!b.stream) { const pic = JSON.stringify(b.messages).includes('image_url'); if (pic && !now.sees) return no(400, 'not a multimodal model');
    return r.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'red', ...(b.tools && now.tools && { tool_calls: [{ id: 'x', type: 'function', function: { name: 'read_file', arguments: '{}' } }] }) }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 5 } })); }
  now.most = Math.max(now.most, ++now.busy); r.on('close', () => { now.busy--; if (!r.writableFinished) now.hung++; });
  const a = now.plan.shift() || { say: 'Done.' }, out = (delta, finish_reason = null) => r.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
  r.writeHead(200, { 'content-type': 'text/event-stream' }); out({ reasoning: 'Let me see.' }); if (now.slow) await new Promise((k) => setTimeout(k, now.slow)); if (r.destroyed) return;
  if (a.say) out({ content: a.say }); (a.calls || []).forEach(([name, args], index) => out({ tool_calls: [{ index, id: `c${index}`, function: { name, arguments: JSON.stringify(args) } }] }));
  out({}, a.calls ? 'tool_calls' : 'stop'); r.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 10 } })}\n\ndata: [DONE]\n\n`); r.end();
};
const listen = (s) => new Promise((ok) => s.listen(0, 'localhost', () => ok(s.address().port)));
const secure = https.createServer({ key: fs.readFileSync(pem), cert: fs.readFileSync(crt) }, answer), open = http.createServer(answer), at = `https://localhost:${await listen(secure)}`, tunnel = `http://localhost:${await listen(open)}`;
test.after(() => { for (const s of [secure, open]) { s.closeAllConnections(); s.close(); } });
const use = async (c, url = tunnel) => { await C.send(c.id, `/server ${url} ${KEY}`); };

test('code only travels encrypted, except to this Mac itself', () => {
  assert.throws(() => address('http://ai.company.com'), /https/); assert.throws(() => address('http://192.168.1.5:8000'), /https/); assert.throws(() => address('https://a:b@x.com'), /only the address/);
  assert.equal(address('ai.company.com/v1/'), 'https://ai.company.com'); assert.equal(address('http://localhost:8000/v1'), 'http://localhost:8000');
});
test('a certificate this Mac does not trust is refused, and the key is not sent', async () => {
  await assert.rejects(inspect(at, KEY), /certificate is not trusted/); assert.equal(now.asked.length, 0);
});
test('a certificate the Mac trusts works', async () => {
  // Node reads this list once, when it starts, so another one asks.
  const ask = `import(${JSON.stringify(path.resolve('src/remote.js'))}).then((m) => m.inspect(${JSON.stringify(at)}, ${JSON.stringify(KEY)})).then((s) => s.name, (e) => e.message).then((t) => { console.log(t); process.exit(); })`;
  const { stdout } = await promisify(execFile)(process.execPath, ['-e', ask], { env: { ...process.env, NODE_EXTRA_CA_CERTS: crt } }); assert.equal(stdout.trim(), NAME);
});
test('setting it up tries the key, tools and pictures first', async () => {
  await assert.rejects(inspect(tunnel, 'wrong'), /did not accept your key/); await assert.rejects(inspect(tunnel, KEY, 'other'), /Say which model/);
  now.tools = false; await assert.rejects(inspect(tunnel, KEY), /did not use a tool.*tool-call-parser/); now.tools = true;
  now.sees = false; assert.equal((await inspect(tunnel, KEY)).sees, false); now.sees = true;
  const s = await inspect(tunnel, KEY); assert.equal(s.name, NAME); assert.equal(s.context, 65536); assert.equal(s.sees, true);
});
test('a chat fixes a file with the model on the server, and nothing is loaded here', async () => {
  const p = project('remote'), c = C.create(p.dir, 'edits'); await use(c); assert.equal(modelPath(), `server:${NAME}`); assert.equal(budget(modelPath()), 60536);
  now.asked = []; now.plan = [{ calls: [['read_file', { path: 'sum.js' }]] }, { calls: [FIX] }, { say: 'Fixed.' }]; await talk(c, 'fix sum');
  assert.match(p.read('sum.js'), /a \+ b/); assert.equal(now.asked[0].model, NAME); assert.ok(!fs.existsSync(path.join(bin, 'started.log'))); assert.equal(stats.state, 'unloaded');
  assert.ok(now.asked[1].messages.some((m) => m.role === 'assistant' && m.reasoning === 'Let me see.')); // or the server reads the whole chat again
  assert.ok(!JSON.stringify(c.items).includes(KEY) && !JSON.stringify(now.asked).includes(KEY)); assert.equal(fs.statSync(path.join(HOME, 'settings.json')).mode & 0o77, 0);
});
test('two chats are answered at the same time', async () => {
  now.slow = 300; now.most = 0; now.plan = []; const a = C.create(project('one').dir), b = C.create(project('two').dir); await Promise.all([talk(a, 'hi'), talk(b, 'hi')]); now.slow = 0; assert.equal(now.most, 2);
});
test('a busy server is tried again, a lost key is not, and a chat that is too long is shortened', async () => {
  const c = C.create(project('busy').dir), said = () => c.items.map((i) => i.text).join('\n'); now.fail = [[503, 'x'], [429, 'x']]; now.plan = [{ say: 'Here I am.' }]; await talk(c, 'hi'); assert.match(said(), /Here I am/); assert.ok(!c.items.some((i) => i.kind === 'error'));
  now.fail = [[400, "This model's maximum context length is 65536 tokens."]]; now.plan = []; await talk(c, 'more'); assert.match(said(), /too long for the team server.*Trying again/); assert.match(said(), /shortened to make room/);
  now.fail = [[401, 'x'], [401, 'x']]; await talk(c, 'again'); assert.equal(now.fail.length, 1); now.fail = []; assert.match(said(), /did not accept your key/);
});
test('stopping hangs up, so the server stops writing too', async () => {
  const c = C.create(project('stop').dir); now.slow = 2000; now.hung = 0; C.send(c.id, 'hi'); while (!now.busy) await new Promise((r) => setTimeout(r, 10)); C.stop(c.id); await c.live.done; await new Promise((r) => setTimeout(r, 100)); now.slow = 0; assert.equal(now.hung, 1);
});
test('a model that sees looks at pictures itself, and /server off brings the local model back', async () => {
  assert.equal(eyes(), `server:${NAME}`); assert.equal(await lookAt('AAAA', 'What is it?'), 'red');
  const c = C.create(project('off').dir); await C.send(c.id, '/server off'); assert.equal(modelPath(), path.join(bin, 'fake.gguf')); assert.equal(settings.server, null); assert.ok(!fs.readFileSync(path.join(HOME, 'settings.json'), 'utf8').includes(KEY));
});
test('a server with more than one model lets the person pick, through the app', async () => {
  now.names = [NAME, 'other']; await assert.rejects(inspect(tunnel, KEY), (e) => e.names.length === 2); assert.equal((await join(tunnel, KEY, NAME)).name, NAME); now.names = null;
  assert.equal(modelPath(), `server:${NAME}`); Object.assign(settings, { model: 'x.gguf', modelName: 'x' }); pickRemote(); assert.equal(modelPath(), `server:${NAME}`); leave(); assert.equal(modelPath(), 'x.gguf'); assert.equal(settings.server, null);
});
