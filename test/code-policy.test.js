// Patchling Code kept off the internet, by the company or by the person.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.PATCHLING_POLICY = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'policy-')), 'policy.json');
import test from 'node:test';
import assert from 'node:assert/strict';
const { bin, project, plan, asked, talk } = await import('./code.fake.js');
const { settings } = await import('../src/config.js');
const P = await import('../src/code/policy.js'), C = await import('../src/code/chat.js'), { wrap } = await import('../src/sandbox.js');
const { find, page } = await import('../src/code/web.js'), { connect } = await import('../src/code/mcp.js'), { tasks } = await import('../src/code/tasks.js'), { more } = await import('../src/code/more.js');
const { inspect, remoteChat, join } = await import('../src/remote.js');

const say = (rules) => fs.writeFileSync(P.FILE, typeof rules === 'string' ? rules : JSON.stringify(rules)), none = () => { fs.rmSync(P.FILE, { force: true }); settings.offline = false; P.settle(); };
const dir = (name) => { const p = project(name); fs.mkdirSync(path.join(p.dir, '../tmp-' + name), { recursive: true }); return [p.dir, path.join(p.dir, '../tmp-' + name)]; };
const goes = (name) => /remote tcp "\*:443"/.test(wrap(...dir(name), 'true', { network: true }).args[1]);

test('without rules it is a switch in the app, and with them only the company can change it', () => {
  none(); assert.ok(P.online()); P.block(true); assert.ok(!P.online()); assert.deepEqual([P.state().blocked, P.state().locked], [true, false]); P.block(false); assert.ok(P.online());
  say({ internet: false }); assert.ok(!P.online()); assert.equal(P.state().locked, true); assert.throws(() => P.block(false), /company blocks/);
  say({ internet: true }); assert.ok(P.online()); none();
});
test('rules that cannot be read, or make no sense, block', () => {
  for (const x of ['{"internet": tr', '', '[]', 'null', { internet: 'yes' }, { internet: null }, { server: 'http://ai.company.com' }]) { say(x); assert.ok(!P.online(), JSON.stringify(x)); }
  fs.rmSync(P.FILE); fs.mkdirSync(P.FILE); assert.ok(!P.online()); fs.rmdirSync(P.FILE); none();
});
test('no way out is left open: commands, pages, searches, MCP servers and other apps', async () => {
  none(); assert.ok(goes('net-a')); say({ internet: false }); assert.ok(!goes('net-b'));
  await assert.rejects(page('https://example.com'), /blocked/); await assert.rejects(find('x', undefined), /blocked/); await assert.rejects(connect({ name: 'x', command: 'true' }, bin), /Your company set this/);
  for (const t of ['web_search', 'web_fetch', 'computer']) await assert.rejects(more[t]({}, { query: 'x', url: 'https://x.y' }, {}), /blocked/, t); none();
});
test('working alone, the model is not offered the internet, installs nothing, and is told so', async () => {
  fs.writeFileSync(path.join(bin, 'brew'), `#!/bin/sh\necho "$@" >> "${bin}/brew.log"\n`, { mode: 0o755 }); say({ internet: false });
  const p = project('alone-off'), c = C.create(p.dir, 'auto'); plan({ calls: [['run', { command: 'brew install stockfish' }], ['run', { command: 'npm install left-pad' }], ['web_fetch', { url: 'https://example.com' }]] }, { say: 'It needs stockfish.' }); await talk(c, 'go');
  const [first, second] = asked(), names = first.tools.map((t) => t.function.name); for (const n of ['web_search', 'web_fetch', 'mcp', 'computer']) assert.ok(!names.includes(n), n);
  assert.ok(!('internet' in first.tools.find((t) => t.function.name === 'run').function.parameters.properties)); assert.match(first.messages[0].content, /Internet access is blocked/); assert.ok(!/set internet to true|brew install/.test(first.messages[0].content));
  assert.ok(!fs.existsSync(path.join(bin, 'brew.log'))); const said = second.messages.slice(-3).map((m) => m.content); assert.match(said[0], /blocked/); assert.match(said[1], /blocked/); assert.match(said[2], /no tool called web_fetch/);
  none(); plan({ say: 'hi' }); await talk(c, 'again'); assert.ok(asked()[0].tools.some((t) => t.function.name === 'web_fetch')); assert.ok(!/is blocked/.test(asked()[0].messages[0].content));
});
test('what already runs with internet ends when it is blocked', () => {
  none(); const t = { id: 'b99', chat: 'x', state: 'running', online: true, pid: 99999999 }, quiet = { ...t, id: 'b98', online: false }; tasks.set('b99', t); tasks.set('b98', quiet);
  say({ internet: false }); P.settle(); assert.equal(t.state, 'stopped'); assert.equal(quiet.state, 'running'); tasks.delete('b99'); tasks.delete('b98'); none();
});
test('the company can name the only team server', async () => {
  say({ internet: false, server: 'https://ai.company.com/v1' }); assert.equal(P.state().server, 'https://ai.company.com');
  await assert.rejects(inspect('https://other.com', 'k'), /only allows the team server https:\/\/ai\.company\.com/); await assert.rejects(join('https://other.com', 'k'), /only allows/); assert.ok(!settings.server);
  settings.server = { url: 'https://other.com', key: 'k', name: 'm' }; await assert.rejects(remoteChat([], [], { model: 'server:m' }), /only allows/); settings.server = null; none();
});
