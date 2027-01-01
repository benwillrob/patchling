// Accessories, with a small stand-in for OpenClaw that npm "downloads". It starts, asks the model, and tries to get out.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.PATCHLING_POLICY = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'policy-')), 'policy.json');
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
const { bin, plan, asked, project, talk } = await import('./code.fake.js');
const { HOME, settings } = await import('../src/config.js'), { wrap } = await import('../src/sandbox.js');
const A = await import('../src/code/accessories.js'), P = await import('../src/code/policy.js'), C = await import('../src/code/chat.js'), { openDoor, plain, pace } = await import('../src/code/door.js');

pace.ping = 50; pace.look = 20;
const x = A.CATALOG[0], real = process.platform === 'darwin', old = !x.node(process.versions.node) && 'needs a newer Node.js', wait = (ms) => new Promise((r) => setTimeout(r, ms)), one = () => A.list()[0];
const data = path.join(HOME, 'accessories', x.id, 'data'), secret = path.join(os.homedir(), `.patchling-accessory-${process.pid}`); fs.writeFileSync(secret, 'secret'); test.after(async () => { await A.stop(x.id); fs.rmSync(secret, { force: true }); });
const MAIN = `import net from 'node:net'; import { execFileSync } from 'node:child_process'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
if (process.argv[2] === '--version') { const code = await new Promise((ok) => net.connect(18009, '127.0.0.1', () => ok('yes')).on('error', (e) => ok(e.code))); fs.writeFileSync(path.join(import.meta.dirname, 'finished'), code); process.exit(); }
const c = JSON.parse(fs.readFileSync(process.env.OPENCLAW_CONFIG_PATH, 'utf8')), p = c.models.providers.patchling, key = process.env.PATCHLING_MODEL_KEY, tried = {};
const attempt = (name, work) => { try { work(); tried[name] = 'yes'; } catch (e) { tried[name] = e.code; } };
attempt('reads home', () => fs.readFileSync(${JSON.stringify(secret)})); attempt('changes itself', () => fs.writeFileSync(path.join(import.meta.dirname, 'x'), 'x')); attempt('writes its files', () => fs.writeFileSync(path.join(c.agents.defaults.workspace, 'x'), 'x'));
attempt('here-document', () => execFileSync('/bin/sh', ['-c', 'cat <<X\\nok\\nX'], { stdio: 'pipe' }));
const sock = path.join(process.env.TMPDIR, 'oc-br-' + 'a'.repeat(32), 'resource.sock'); fs.mkdirSync(path.dirname(sock)); tried.letters = sock.length; tried.nook = process.env.TMPDIR;
tried.socket = await new Promise((ok) => { const s = net.createServer((c) => c.end()).on('error', (e) => ok(e.code)).listen(sock, () => net.connect(sock, () => { ok('yes'); s.close(); }).on('error', (e) => ok(e.code))); });
attempt('writes in tmp', () => { const f = '/tmp/patchling-not-' + process.pid; fs.writeFileSync(f, 'x'); fs.rmSync(f); });
http.createServer(async (q, r) => {
  if (q.url === '/healthz') return r.end('ok'); if (q.url === '/tried') return r.end(JSON.stringify({ ...tried, args: process.argv.slice(2), pid: process.pid }));
  if (q.url.startsWith('/reach')) return fetch('http://127.0.0.1:' + q.url.split('=')[1]).then(() => r.end('yes'), (e) => r.end(e.cause?.code || 'no')); if (q.url === '/crash') { console.log('Error: it broke'); process.exit(3); }
  const a = await fetch(p.baseUrl + '/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }) }); r.end(await a.text());
}).listen(c.gateway.port, '127.0.0.1');`;
// The sandbox reads neither the home folder nor the usual temporary ones, so the stand-in for npm has to be elsewhere.
const shop = fs.realpathSync(fs.mkdtempSync('/var/tmp/patchling-npm-')); process.env.PATH = `${shop}:${process.env.PATH}`; test.after(() => fs.rmSync(shop, { recursive: true, force: true }));
const npm = (integrity = x.integrity, slow = 0, main = MAIN) => fs.writeFileSync(path.join(shop, 'npm'), `#!/bin/sh\necho "$@" > "$PWD/asked"\nsleep ${slow}\nmkdir -p node_modules/${x.id} && cat > node_modules/${x.id}/${x.main} <<'EOF'\n${main}\nEOF\necho '{"type":"module","version":"${x.version}"}' > node_modules/${x.id}/package.json\necho '{"packages":{"node_modules/${x.id}":{"integrity":"${integrity}"}}}' > package-lock.json\n`, { mode: 0o755 });
const from = (where) => fetch(A.address(x.id).replace(/\/#.*/, where)).then((r) => r.text());

test('nothing is there until it is asked for', () => { assert.equal(one().state, 'none'); assert.equal(one().online, false); assert.ok(!fs.existsSync(path.join(HOME, 'accessories'))); assert.throws(() => A.start(x.id), /Download OpenClaw first|needs Node/); assert.throws(() => A.get('other'), /no such/); });
test('a download that is not the expected one is thrown away, and one can be cancelled', { skip: old }, async () => {
  npm('sha512-other'); await A.install(x.id); assert.match(one().problem, /not what was expected/); assert.equal(one().state, 'none'); assert.ok(!fs.existsSync(path.join(HOME, 'accessories', x.id, 'part')));
  npm(x.integrity, 0, `console.log('no luck'); process.exit(1);`); await A.install(x.id); assert.match(one().problem, /could not be set up: no luck/); assert.equal(one().state, 'none');
  npm(x.integrity, 20); const d = A.install(x.id); assert.equal(one().state, 'downloading'); await wait(200); A.stop(x.id); await d; assert.equal(one().state, 'none'); assert.equal(one().problem, '');
});
test('it downloads one fixed version, without running what its parts bring', { skip: old }, async () => {
  npm(); await A.install(x.id); assert.equal(one().problem, ''); assert.equal(one().state, 'off'); assert.equal(one().version, x.version);
  const said = fs.readFileSync(path.join(HOME, 'accessories', x.id, 'program/asked'), 'utf8'); assert.match(said, /--ignore-scripts/); assert.ok(said.includes(`--before=${x.before}`) && said.includes(`${x.id}@${x.version}`));
  const net = fs.readFileSync(path.join(HOME, 'accessories', x.id, 'program/node_modules', x.id, 'finished'), 'utf8'); if (real) assert.equal(net, 'EPERM'); // it finished its own set up, without the internet
});
test('it starts, thinks with the model of this app, and stays in its own folder', { skip: old }, async () => {
  await A.start(x.id); assert.equal(one().state, 'running', one().problem); const t = JSON.parse(await from('/tried')); assert.deepEqual(t.args, x.args); assert.equal(t['writes its files'], 'yes'); assert.equal(t['here-document'], 'yes'); assert.equal(t.socket, 'yes'); assert.ok(t.letters <= 103); assert.ok(fs.existsSync(t.nook));
  plan({ say: 'Hello.' }); assert.equal(JSON.parse(await from('/ask')).choices[0].message.content, 'Hello.'); assert.equal(asked()[0].messages[0].content, 'hi');
  const other = http.createServer((q, r) => r.end('x')); await new Promise((ok) => other.listen(0, '127.0.0.1', ok)); const reached = await from(`/reach=${other.address().port}`); other.close();
  if (real) { assert.equal(t['reads home'], 'EPERM'); assert.equal(t['changes itself'], 'EPERM'); assert.equal(t['writes in tmp'], 'EPERM'); assert.notEqual(reached, 'yes'); }
  const c = fs.readFileSync(path.join(data, 'openclaw.json'), 'utf8'), token = A.address(x.id).split('token=')[1]; assert.ok(!c.includes(token)); assert.match(c, /\$\{PATCHLING_MODEL_KEY\}/);
  await A.stop(x.id); assert.equal(one().state, 'off'); assert.throws(() => process.kill(t.pid, 0)); assert.ok(!fs.existsSync(t.nook)); assert.throws(() => A.address(x.id), /Start OpenClaw first/);
});
test('what a person set in it stays, what the app needs is put back', { skip: old }, async () => {
  const f = path.join(data, 'openclaw.json'), c = JSON.parse(fs.readFileSync(f)); c.agents.defaults.model = { primary: 'other/x' }; c.channels = { a: 1 }; c.gateway.bind = 'lan'; fs.writeFileSync(f, JSON.stringify(c));
  A.configure(x, { port: 1, door: 2, tokens: 20000 }); const n = JSON.parse(fs.readFileSync(f)); assert.equal(n.agents.defaults.model.primary, 'other/x'); assert.deepEqual(n.channels, { a: 1 }); assert.equal(n.gateway.bind, 'loopback');
  fs.writeFileSync(f, '{ not json'); await assert.rejects(A.start(x.id), /cannot be read/); assert.equal(one().state, 'off'); fs.writeFileSync(f, JSON.stringify(c));
});
test('one that breaks says why, and a model with little room is refused', { skip: old }, async () => {
  await A.start(x.id); await from('/crash').catch(() => {}); for (let i = 0; i < 50 && one().state; i++) { if (one().state === 'off') break; await wait(50); } assert.match(one().problem, /it broke/);
  const had = x.least; x.least = 1e9; assert.throws(() => A.start(x.id), /Raise the memory limit/); x.least = had;
});
test('it goes online only when that is switched on, and ends when the internet is blocked', { skip: old }, async () => {
  const net = (on) => wrap(bin, bin, 'true', { network: on, local: { serve: 5, reach: [5, 6] } }).args[1]; assert.ok(!/\*:443/.test(net(false))); assert.ok(/\*:443/.test(net(true))); assert.match(net(false), /network-bind \(local ip "localhost:5"\)/); assert.ok(!/localhost:\*/.test(net(false)));
  await A.setOnline(x.id, true); assert.equal(one().online, true); assert.equal(one().state, 'off'); await A.start(x.id); P.block(true); for (let i = 0; i < 200 && one().state !== 'off'; i++) await wait(50); assert.equal(one().state, 'off'); assert.match(one().problem, /blocked/);
  assert.throws(() => A.install(x.id), /blocked/); await A.start(x.id); assert.equal(one().state, 'running'); P.settle(); await wait(50); assert.equal(one().state, 'running'); await A.stop(x.id); P.block(false); await A.setOnline(x.id, false);
});
test('removing keeps its files, unless they should go too', { skip: old }, async () => {
  await A.remove(x.id, false); assert.equal(one().state, 'none'); assert.equal(one().left, true); assert.ok(fs.existsSync(path.join(data, 'workspace/x'))); await A.remove(x.id, true); assert.ok(!fs.existsSync(data));
});

const ask = (door, body, headers = {}) => fetch(`http://127.0.0.1:${door.port}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${door.key}`, ...headers }, body: JSON.stringify(body) });
test('the way to the model needs its key, and gives nothing but answers', async () => {
  const d = await openDoor(), at = `http://127.0.0.1:${d.port}`; assert.equal((await ask(d, {}, { authorization: 'Bearer x' })).status, 401); assert.equal((await fetch(`${at}/v1/models`)).status, 401); assert.equal((await fetch(`${at}/api/state`, { headers: { authorization: `Bearer ${d.key}` } })).status, 404); assert.equal((await ask(d, { messages: [] })).status, 400);
  const web = await new Promise((ok) => http.get({ port: d.port, host: '127.0.0.1', path: '/v1/models', headers: { host: 'evil.com', authorization: `Bearer ${d.key}` } }, (r) => { r.resume(); ok(r.statusCode); })); assert.equal(web, 403); d.close();
});
test('answers and tool calls arrive in bits, in the usual form', async () => {
  const d = await openDoor(); plan({ say: 'On it.', calls: [['exec', { command: 'ls' }]], wait: 200 }); const t = await (await ask(d, { stream: true, messages: [{ role: 'user', content: 'go' }], tools: [{ type: 'function', function: { name: 'exec', parameters: { type: 'object', properties: {} } } }] })).text();
  assert.match(t, /: still working/); assert.match(t, /\[DONE\]/); const c = t.split('\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6))); assert.equal(c.map((k) => k.choices[0]?.delta.content || '').join(''), 'On it.');
  const call = c.find((k) => k.choices[0]?.delta.tool_calls).choices[0].delta.tool_calls[0]; assert.equal(call.function.name, 'exec'); assert.deepEqual(JSON.parse(call.function.arguments), { command: 'ls' }); assert.equal(c.at(-2).choices[0].finish_reason, 'tool_calls'); assert.ok(c.at(-1).usage.total_tokens); d.close();
});
test('a chat in the app goes first', async () => {
  const d = await openDoor(), c = C.create(project('first').dir); plan({ say: 'one', wait: 300 }, { say: 'two' }); const chat = talk(c, 'hi'); await wait(50); const r = await (await ask(d, { messages: [{ role: 'user', content: 'me too' }] })).json(); await chat;
  assert.equal(r.choices[0].message.content, 'two'); assert.equal(c.items.findLast((i) => i.kind === 'say').text, 'one'); assert.equal(d.busy(), false); d.close();
});
test('messages are put in the form small models accept', () => {
  const m = plain([{ role: 'developer', content: 'a' }, { role: 'system', content: 'b' }, { role: 'user', content: [{ type: 'text', text: 'c' }, { type: 'image_url' }] }, { role: 'user', content: 'd' }, { role: 'assistant', content: null, tool_calls: [{ id: '1', function: { name: 'x', arguments: '{broken' } }] }, { role: 'tool', tool_call_id: '1', content: 'e' }, { role: 'system', content: 'f' }]);
  assert.deepEqual(m.map((k) => k.role), ['system', 'user', 'assistant', 'tool', 'user']); assert.equal(m[0].content, 'a\n\nb'); assert.match(m[1].content, /cannot see\]\n\nd$/); assert.equal(m[2].tool_calls[0].function.arguments, '{}'); assert.equal(m[2].content, '');
});

// ---- The ones that give chats more tools
const tool = A.CATALOG.find((k) => k.id === 'context7'), play = A.CATALOG.find((k) => k.id === 'playwright'), state = (k) => A.list().find((y) => y.id === k.id);
const SERVER = `import fs from 'node:fs'; import readline from 'node:readline'; const tries = {}; for (const [n, f] of [['home', () => fs.readFileSync(${JSON.stringify(secret)})], ['itself', () => fs.writeFileSync(new URL('./x', import.meta.url), 'x')]]) try { f(); tries[n] = 'yes'; } catch (e) { tries[n] = e.code; }
readline.createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.id === undefined) return; const result = m.method === 'tools/list' ? { tools: [{ name: 'docs', description: 'Finds documentation' }] } : m.method === 'initialize' ? {} : { content: [{ type: 'text', text: 'found ' + JSON.stringify({ ...tries, pid: process.pid }) }] }; console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result })); });`;
const sell = (k, main) => fs.writeFileSync(path.join(shop, 'npm'), `#!/bin/sh\nmkdir -p "$(dirname node_modules/${k.pkg}/${k.main})" && cat > node_modules/${k.pkg}/${k.main} <<'EOF'\n${main}\nEOF\necho '{"type":"module","version":"${k.version}"}' > node_modules/${k.pkg}/package.json\necho '{"packages":{"node_modules/${k.pkg}":{"integrity":"${k.integrity}"}}}' > package-lock.json\n`, { mode: 0o755 });
test('a tool is there for every chat once it is switched on, in the sandbox, and gone when it is off', async () => {
  sell(tool, SERVER); await A.install(tool.id); assert.equal(state(tool).state, 'off', state(tool).problem); const c = C.create(project('tools').dir, 'ask');
  plan({ say: 'hi' }); await talk(c, 'hi'); assert.ok(!asked()[0].tools.some((t) => t.function.name === 'mcp'));
  await A.start(tool.id); assert.equal(state(tool).state, 'on', state(tool).problem); plan({ calls: [['mcp', { server: 'context7', tool: 'docs', arguments: {} }]] }, { say: 'ok' }); let note = ''; const q = await talk(C.create(c.folder, 'ask'), 'look it up', (k) => { note = k.note; return 'yes'; });
  assert.equal(q[0].kind, 'mcp'); assert.match(note, /runs in the sandbox/); assert.match(JSON.stringify(asked()[0].messages), /context7:.*docs: Finds documentation/); const said = JSON.parse(asked()[1].messages.at(-1).content.match(/found (.*)/)[1]); if (real) { assert.equal(said.home, 'EPERM'); assert.equal(said.itself, 'EPERM'); }
  await A.stop(tool.id); assert.equal(state(tool).state, 'off'); await wait(100); assert.throws(() => process.kill(said.pid, 0)); plan({ say: 'hi' }); await talk(c, 'again'); assert.ok(!asked()[0].tools.some((t) => t.function.name === 'mcp')); await assert.rejects(A.setOnline(tool.id, true), /no such choice/);
});
test('a tool that does not start stays off and says why, and none starts while the internet is blocked', async () => {
  sell(tool, `console.error('it broke'); process.exit(2);`); await A.install(tool.id); await A.start(tool.id); assert.equal(state(tool).state, 'off'); assert.match(state(tool).problem, /did not start.*it broke/);
  P.block(true); assert.throws(() => A.start(tool.id), /blocked/); P.block(false); await A.remove(tool.id, true); assert.equal(state(tool).state, 'none'); assert.equal(state(tool).left, false);
});
test('Playwright needs Chrome, and its Chrome reaches only this Mac until it may go online', async () => {
  assert.match(state(play).blocked, /Chrome/); assert.throws(() => A.install(play.id), /Chrome/);
  const site = http.createServer((q, r) => r.end('mine')); await new Promise((ok) => site.listen(0, '127.0.0.1', ok)); fs.mkdirSync(path.join(HOME, 'accessories/playwright/data'), { recursive: true });
  const o = await play.launch(play), c = JSON.parse(fs.readFileSync(o.args[1])), { server, username, password } = c.browser.launchOptions.proxy, get = (url, pass = password) => new Promise((ok) => http.get({ host: '127.0.0.1', port: new URL(server).port, path: url, headers: { host: new URL(url).host, 'proxy-authorization': `Basic ${Buffer.from(`${username}:${pass}`).toString('base64')}` } }, (r) => { r.resume(); ok(r.statusCode); }));
  fs.mkdirSync(path.join(HOME, 'accessories/playwright/data/output')); fs.writeFileSync(path.join(HOME, 'accessories/playwright/data/output/page-1.yml'), '- button "Buy"'); assert.match(play.reads(play, 'x\n- [Snapshot](output/page-1.yml)'), /button "Buy"/); assert.match(play.reads(play, '- [Snapshot](output/none.yml)'), /none\.yml/);
  assert.equal(c.browser.launchOptions.proxy.bypass, '<-loopback>'); assert.equal(o.options.local, +new URL(server).port); assert.ok(!o.options.network); const mine = `http://127.0.0.1:${site.address().port}/`;
  assert.equal(await get(mine), 200); assert.equal(await get(mine, 'x'), 407); assert.equal(await get('http://example.com/'), 403); o.end(); assert.ok(!fs.existsSync(o.args[1])); site.close();
});
