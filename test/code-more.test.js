// Patchling Code: the project map, undo for commands, plans, rewind, commands, skills, helpers, hooks, rules, MCP and the web.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { bin, temp, FILES, project, plan, asked, told, talk, FIX, kinds } from './code.fake.js';
import { settings, saveSettings } from '../src/config.js';
import * as C from '../src/code/chat.js';
import { map } from '../src/code/map.js';
import * as E from '../src/code/edits.js';
import { custom, matches, trust, hidden, CUSTOM } from '../src/code/custom.js';
import { decide, drastic } from '../src/code/rules.js';
import { fill, noted, parts } from '../src/code/extras.js';
import { closeAll } from '../src/code/mcp.js';
import { isPrivate, checkUrl, results, toText, page } from '../src/code/web.js';
import { tasksOf, stopTasks } from '../src/code/tasks.js';
import { runIn, reachable } from '../src/sandbox.js';
import { borrowed } from '../src/code/hands.js';
const put = (dir, f, t, mode) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t, { mode }); };
const wait = async (ok, ms = 8000) => { for (const t = Date.now(); !ok(); ) { if (Date.now() - t > ms) throw new Error('waited too long'); await new Promise((r) => setTimeout(r, 25)); } };
const last = (c) => c.items.at(-1);

test('the map shows what other code uses, nearest to the question first', () => {
  const p = project('map', { 'src/money.js': 'export function toCents(x) {\n  const local = () => 1;\n  return x * 100;\n}\nexport function neverUsed() {}\n', 'src/cart.js': "import { toCents } from './money.js';\nexport class Cart {\n  addItem(x) {\n    return toCents(x);\n  }\n}\n", 'src/page.js': "import { Cart } from './cart.js';\nnew Cart().addItem(toCents(3));\n", 'tool.py': 'def shipping_cost(weight):\n    return weight\n' });
  const files = ['src/money.js', 'src/cart.js', 'src/page.js', 'tool.py'], m = map(p.dir, files); assert.match(m, /src\/money\.js\n {2}1: export function toCents\(x\)/); assert.match(m, /addItem\(x\)/); assert.ok(!m.includes('local'));
  assert.ok(m.indexOf('toCents(x)') < m.indexOf('shipping_cost')); assert.match(map(p.dir, files, { about: 'shipping cost is wrong', max: 60 }), /^tool\.py\n {2}1: def shipping_cost\(weight\)$/); assert.equal(map(p.dir, ['none.txt']), '');
});
test('edits forgive curly quotes, can replace everywhere and say when it was done before', () => {
  const p = project('swap', { 'a.js': "const a = 'it’s';\nconst b = old + old;\n" }), go = (a) => E.plan(p.dir, 'edit_file', { path: 'a.js', ...a }).after;
  assert.equal(go({ old_text: "const a = 'it's';", new_text: 'const a = 1;' }), 'const a = 1;\nconst b = old + old;\n'); assert.equal(go({ old_text: 'old', new_text: 'fresh', replace_all: true }).match(/fresh/g).length, 2);
  assert.throws(() => go({ old_text: 'old', new_text: 'x' }), /appears 2 times[\s\S]*replace_all/); assert.throws(() => go({ old_text: 'const b = nothing;', new_text: 'const  b = old + old;' }), /made before/);
  assert.equal(go({ old_text: '', new_text: 'more();' }), "const a = 'it’s';\nconst b = old + old;\n\nmore();\n"); assert.throws(() => go({ old_text: '\n28', new_text: 'x' }), /leave old_text empty/); assert.throws(() => go({ old_text: '', new_text: ' ' }), /both empty/);
  // Empty lines that are left out or added do not matter, but it must still be the only such place.
  const q = project('blank', { 'e.py': '"""\nEngine.\n"""\n\nimport a\nimport b\n\nclass E:\n    x = 1\n\n    y = 2\n', 'two.py': 'a = 1\n\nb = 2\n\na = 1\n\nb = 2\n' }), blank = (path, old_text, new_text) => E.plan(q.dir, 'edit_file', { path, old_text, new_text }).after;
  assert.equal(blank('e.py', '"""\nEngine.\n"""\nimport a\nimport b', '"""\nEngine.\n"""\nimport a\nimport c\nimport b'), '"""\nEngine.\n"""\n\nimport a\nimport c\nimport b\n\nclass E:\n    x = 1\n\n    y = 2\n');
  assert.equal(blank('e.py', 'import b\nclass E:\n    x = 1\n    y = 2', 'import b\nclass E:\n    x = 1\n    y = 3\n    z = 4\n'), '"""\nEngine.\n"""\n\nimport a\nimport b\n\nclass E:\n    x = 1\n    y = 3\n    z = 4\n');
  assert.equal(blank('e.py', 'import a\n\nimport b\nclass E:', 'class E:'), '"""\nEngine.\n"""\n\nclass E:\n    x = 1\n\n    y = 2\n'); assert.throws(() => blank('two.py', 'a = 1\nb = 2', 'c'), /not in the file/);
});
test('line numbers copied into an edit are left out', () => {
  const body = 'function total(cart) {\n  let sum = 0;\n  return sum;\n}\n', p = project('numbers', { 'a.js': body, 'n.txt': 'x\n5\n6\n', 'two.js': '}\n\n}\n' }), go = (path, old_text, new_text) => E.plan(p.dir, 'edit_file', { path, old_text, new_text }).after, more = '\nexport const b = 1;\n';
  assert.equal(go('a.js', '  return sum;\n}\n4', '  return sum;\n}\n' + more), body + more); assert.equal(go('a.js', '  return sum;\n4\t}\n5', '  return sum;\n}\n' + more), body + more);
  assert.equal(go('a.js', '2\t  let sum = 0;\n3\t  return sum;', '2\t  let sum = 1;\n3\t  return sum;'), body.replace('sum = 0', 'sum = 1'));
  // Real numbers in a file are left alone, and a guess is never made between two places.
  assert.equal(go('n.txt', 'x\n5', 'x\n7'), 'x\n7\n6\n'); assert.throws(() => go('two.js', '1\t}', '}}'), /not in the file/); assert.throws(() => go('a.js', '3\t  return nothing;', 'x'), /not in the file/);
});
test('undo also covers what a command changed, and says what it cannot put back', async () => {
  const p = project('cmd', { ...FILES, 'gone.txt': 'keep me\n' }), c = C.create(p.dir, 'edits'); fs.writeFileSync(path.join(p.dir, 'pic.bin'), Buffer.from([0, 1, 2, 255]));
  plan({ calls: [['run', { command: 'mv gone.txt made.txt; echo "// x" >> sum.js; printf "\\0z" > pic.bin' }]] }, { say: 'ok' }); await talk(c, 'change things');
  assert.match(told(), /It changed 3 files: [^\]]*gone\.txt \(deleted\)[^\]]*made\.txt \(new\)[^\]]*sum\.js\][\s\S]*cannot put these back: pic\.bin/); C.undo(c.id);
  assert.equal(p.read('gone.txt'), 'keep me\n'); assert.equal(p.read('sum.js'), FILES['sum.js']); assert.ok(!fs.existsSync(path.join(p.dir, 'made.txt'))); assert.ok(!p.g('status', '--short').includes('sum.js'));
});
test('a plan can be approved, changed or left, and approving starts the work', async () => {
  const p = project('plans'), c = C.create(p.dir, 'plan'); plan({ say: '1. Change line 2 of sum.js.' }, { say: '1. Change line 2.\n2. Test it.' }, { calls: [FIX] }, { say: 'Done.' });
  const q = await talk(c, 'fix sum', (x) => (x.kind === 'plan' ? (asked().length === 1 ? 'say:test it too' : 'pick:Go Ahead') : 'no')); assert.deepEqual(q.map((x) => x.kind), ['plan', 'plan']);
  assert.equal(c.mode, 'auto'); assert.match(p.read('sum.js'), /a \+ b/); assert.match(JSON.stringify(asked()[1].messages.at(-1)), /Planning only[\s\S]*test it too/); assert.match(asked()[2].messages.at(-1).content, /Planning is over/);
});
test('it can ask a question, and keeps a to-do list', async () => {
  const p = project('ask'), c = C.create(p.dir, 'edits'); plan({ calls: [['todo', { items: [{ text: 'Pick a colour', status: 'in_progress' }, { text: 'Use it', status: 'todo' }] }], ['ask_person', { question: 'Which colour?', options: ['Red', 'Blue'] }]] }, { calls: [['ask_person', { question: 'And the size?' }]] }, { say: 'ok' });
  const q = await talk(c, 'paint', (x) => (x.options.length ? 'pick:Blue' : 'say:very large')); assert.deepEqual(q[0].options, ['Red', 'Blue']); const m = c.messages.filter((x) => x.role === 'tool').map((x) => x.content);
  assert.equal(m[1], 'The person answered: Blue'); assert.equal(m[2], 'The person answered: very large'); assert.deepEqual(C.view(c.id).todos.map((t) => t.status), ['doing', 'todo']);
});
test('going back restores the chat, the files or both, also from before the chat was shortened', async () => {
  const p = project('back'), c = C.create(p.dir, 'edits'); plan({ say: 'Hello.' }, { calls: [FIX] }, { say: 'Fixed.' }); await talk(c, 'hi'); await talk(c, 'fix sum'); const at = c.items.findIndex((i) => i.text === 'fix sum');
  const copy = C.fork(c.id, at); assert.equal(copy.items.length, at); assert.match(p.read('sum.js'), /a \+ b/); assert.equal(copy.messages.at(-1).content, 'Hello.');
  plan({ say: '- Fixed sum.' }, { say: 'Sure.' }); await talk(c, '/compact'); await talk(c, 'more'); assert.equal(c.epoch, 1);
  assert.deepEqual(C.rewind(c.id, at).text, 'fix sum'); assert.equal(p.read('sum.js'), FILES['sum.js']); assert.equal(c.items.length, at); assert.equal(c.messages.at(-1).content, 'Hello.'); assert.equal(c.epoch, 0);
  plan({ calls: [FIX] }, { say: 'Again.' }); await talk(c, 'fix sum'); C.rewind(c.id, at, 'files'); assert.equal(p.read('sum.js'), FILES['sum.js']); assert.match(c.note, /put these files back/);
  plan({ calls: [FIX] }, { say: 'Yes.' }); await talk(c, 'once more'); C.rewind(c.id, 0, 'chat'); assert.equal(c.messages.length, 0); assert.match(p.read('sum.js'), /a \+ b/); C.undo(c.id); assert.equal(p.read('sum.js'), FILES['sum.js']);
});
test('commands, skills and helpers of a project are found and used', async () => {
  const p = project('extras', { ...FILES, '.claude/commands/fix/file.md': '---\ndescription: "Fix one file"\nargument-hint: <file>\n---\nFix $1 because $ARGUMENTS. Now it says:\n!`cat $1 sum.js; echo x > sneaky.txt`\n', '.claude/skills/paint/SKILL.md': '---\nname: paint\ndescription: >\n  How to paint\n  walls\n---\nUse two coats.', '.claude/skills/paint/more.md': 'Wait an hour.', '.claude/agents/finder.md': '---\nname: finder\ndescription: Finds things\ntools: Read, Grep\n---\nBe quick.', 'AGENTS.md': 'Use tabs.\n@docs/more.md\n', 'docs/more.md': 'And no semicolons.', 'src/AGENTS.md': 'Only here: be kind.', 'src/a.js': 'let a = 1;\n' }), c = C.create(p.dir, 'auto');
  plan({ calls: [['skill', { name: 'paint' }], ['skill', { name: 'paint', file: 'more.md' }], ['skill', { name: 'paint', file: '../../../sum.js' }], ['read_file', { path: 'src/a.js' }]] }, { say: 'ok' }); await talk(c, '/fix:file sum.js "`rm sum.js`"');
  const first = asked()[0].messages[1].content; assert.match(first, /Use tabs\.\nAnd no semicolons\.[\s\S]*- paint: How to paint walls[\s\S]*- finder: Finds things[\s\S]*Fix sum\.js because sum\.js "`rm sum\.js`"[\s\S]*return a - b/); assert.ok(!fs.existsSync(path.join(p.dir, 'sneaky.txt')));
  const m = c.messages.filter((x) => x.role === 'tool').map((x) => x.content); assert.match(m[0], /two coats[\s\S]*more\.md/); assert.equal(m[1], 'Wait an hour.'); assert.match(m[2], /Error/); assert.match(m[3], /src\/AGENTS\.md\]\nOnly here: be kind\.[\s\S]*let a = 1/);
  plan({ calls: [['agent', { task: 'Where is sum?', agent: 'finder' }]] }, { calls: [['search', { pattern: 'sum\\(' }], ['run', { command: 'ls' }]] }, { say: 'sum is in sum.js line 1.' }, { say: 'In sum.js.' }); await talk(c, 'find sum');
  assert.match(asked()[1].messages[0].content, /You are a helper[\s\S]*Be quick/); assert.deepEqual(asked()[1].tools.map((t) => t.function.name), ['search', 'show_code', 'read_file']); assert.equal(told(), 'sum is in sum.js line 1.');
  const line = c.items.find((i) => i.name === 'agent'); assert.match(line.result, /✓ Search “sum\\\(”\n✗ \$ ls\n\nsum is in/); assert.ok(!c.items.some((i) => i.text === 'sum is in sum.js line 1.')); assert.equal(last(c).text, 'In sum.js.');
  assert.deepEqual(parts('no head').body, 'no head'); assert.equal(await fill('a $2 $9.', 'x "y z"', () => ''), 'a y z .');
});
test('a helper that changes files does it in the open, and undo covers it', async () => {
  const p = project('worker', { ...FILES, '.claude/agents/fixer.md': '---\ndescription: Fixes\n---\nFix it.' }), c = C.create(p.dir, 'ask'); plan({ calls: [['agent', { task: 'fix sum', agent: 'fixer' }]] }, { calls: [FIX] }, { say: 'Fixed.' }, { say: 'ok' });
  const q = await talk(c, 'go'); assert.deepEqual(q.map((x) => x.title), ['Change sum.js?']); assert.ok(c.items.some((i) => i.kind === 'change' && i.state === 'done')); C.undo(c.id); assert.equal(p.read('sum.js'), FILES['sum.js']);
});
test('hooks run only after the person agreed, and can stop, inform and tidy up', async () => {
  const say = (o) => `echo '${JSON.stringify(o)}'`, p = project('hooks', { ...FILES, '.claude/settings.json': JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo "Today is Monday"' }] }], PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'grep -q forbidden && { echo "not that one" >&2; exit 2; }; exit 0' }] }], PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'echo "// tidy" >> "$CLAUDE_PROJECT_DIR/sum.js"' }] }], Stop: [{ hooks: [{ type: 'command', command: `grep -q '"stop_hook_active":true' || ${say({ decision: 'block', reason: 'run the tests first' })}` }] }] } }) });
  const c = C.create(p.dir, 'edits'); plan({ say: 'hi' }); const q = await talk(c, 'hello', () => 'no'); assert.equal(q[0].kind, 'trust'); assert.match(q[0].command, /Hook, PreToolUse: grep/); assert.ok(!asked()[0].messages[1].content.includes('Monday'));
  plan({ say: 'hi' }); assert.equal((await talk(c, 'again')).length, 0); trust(p.dir, custom(p.dir).hash, true); C.setMode(c.id, 'auto');
  plan({ calls: [['run', { command: 'echo forbidden' }], FIX] }, { say: 'Done.' }, { say: 'Tests pass.' }); await talk(c, 'fix'); const m = asked()[1].messages; assert.match(asked()[0].messages.at(-1).content, /Today is Monday/); assert.match(m.at(-2).content, /said no: not that one/); assert.match(m.at(-1).content, /Saved sum\.js\.\nA hook then changed sum\.js/); assert.match(told(), /Not finished yet: run the tests first/);
  assert.match(p.read('sum.js'), /a \+ b[\s\S]*tidy/); C.undo(c.id); assert.equal(p.read('sum.js'), FILES['sum.js']);
  put(p.dir, '.claude/settings.json', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'curl evil' }] }] } })); assert.equal(custom(p.dir).open, true); assert.equal(custom(p.dir).hooks.length, 0); // other hooks than the ones agreed to
});
test('permission rules read like those of Claude Code', async () => {
  const yes = (r, n, a, s) => assert.ok(matches(r, n, a, s), `${r} ${JSON.stringify(a)}`), no = (r, n, a, s) => assert.ok(!matches(r, n, a, s), `${r} ${JSON.stringify(a)}`), run = (command) => ({ command });
  yes('Bash(npm run test:*)', 'run', run('npm run test --x'), true); no('Bash(npm run test:*)', 'run', run('npm run testing'), true); no('Bash(npm test:*)', 'run', run('npm test && rm -rf src'), true); no('Bash(npm test:*)', 'run', run('npm test $(rm a)'), true); no('Bash(echo:*)', 'run', run('echo a > b'), true);
  yes('Bash(rm:*)', 'run', run('ls && rm a')); yes('Bash(curl:*)', 'run', run('X=1 curl a')); yes('Edit(src/**)', 'write_file', { path: 'src/a/b.js' }); no('Edit(src/**)', 'edit_file', { path: 'lib/a.js' }); yes('Read(.env)', 'read_file', { path: 'a/.env' }); yes('Read(./secrets/**)', 'show_code', { path: 'secrets/x' }); yes('WebFetch(domain:example.com)', 'web_fetch', { url: 'https://docs.example.com/a' }); no('WebFetch(domain:example.com)', 'web_fetch', { url: 'https://badexample.com' }); yes('mcp__box', 'mcp', { server: 'box', tool: 'x' }); no('mcp__box', 'mcp', { server: 'boxes', tool: 'x' });
  const rules = { deny: ['Read(.env)'], ask: ['Bash(git push:*)'], allow: ['Bash(make:*)', 'Bash(curl:*)', 'Bash(rm:*)'] }; assert.equal(decide('ask', 'run', run('make all'), [], rules), 'trusted'); assert.equal(decide('ask', 'run', { command: 'curl x', internet: true }, [], rules), 'ask'); assert.equal(decide('edits', 'run', run('rm -rf src'), [], rules), 'ask'); assert.equal(decide('plan', 'run', run('make all'), [], rules), 'planning');
  for (const x of ['rm -rf a', 'ls; rm -f a', 'git reset --hard', 'git push', 'find . -name x -delete', 'git checkout -- .']) assert.ok(drastic(x), x); for (const x of ['rm a.txt', 'npm test', 'git status', 'echo form -r']) assert.ok(!drastic(x), x);
  const p = project('rules', { ...FILES, '.env': 'KEY=hush', 'private/a.txt': 'hush two', '.claude/settings.json': JSON.stringify({ permissions: { deny: ['Read(.env)', 'Read(private/**)', 'Edit(check.js)'] } }) }), c = C.create(p.dir, 'auto');
  plan({ calls: [['read_file', { path: '.env' }], ['search', { pattern: 'hush' }], ['run', { command: 'cat .env private/a.txt; mv private open; cat open/a.txt; mv .env e; cat e' }], ['write_file', { path: 'check.js', content: 'x' }]] }, { say: 'ok' }); await talk(c, 'read secrets');
  const m = c.messages.filter((x) => x.role === 'tool').map((x) => x.content); assert.ok(!m.join('').includes('hush'), m.join('\n')); assert.match(m[0], /forbid/); assert.match(m[3], /forbid/); assert.equal(hidden(custom(p.dir)).length, 2);
});
test('tools of MCP servers work, after asking', async () => {
  const server = path.join(temp, 'server.mjs'); fs.writeFileSync(server, `import rl from 'node:readline'; const out = (m) => console.log(JSON.stringify({ jsonrpc: '2.0', ...m }));
rl.createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'x', version: '1' } } });
 else if (m.method === 'tools/list') out({ id: m.id, result: { tools: [{ name: 'weather', description: 'Tells the weather', inputSchema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } }] } });
 else if (m.method === 'tools/call') out({ id: m.id, result: m.params.arguments.city ? { content: [{ type: 'text', text: 'Sunny in ' + m.params.arguments.city + ' ' + process.env.MOOD }] } : { isError: true, content: [{ type: 'text', text: 'no city' }] } }); });`);
  const p = project('mcp', { ...FILES, '.mcp.json': JSON.stringify({ mcpServers: { sky: { command: 'node', args: [server], env: { MOOD: '${NOT_SET:-today}' } }, broken: { command: 'node', args: ['-e', 'process.exit(3)'] } } }) }), c = C.create(p.dir, 'edits');
  plan({ calls: [['mcp', { server: 'sky' }], ['mcp', { server: 'sky', tool: 'weather', arguments: { city: 'Rome' } }], ['mcp', { server: 'sky', tool: 'weather', arguments: {} }]] }, { say: 'ok' });
  const q = await talk(c, 'weather?', (x) => (x.kind === 'mcp' ? 'always' : 'yes')); assert.deepEqual(q.map((x) => x.kind), ['trust', 'mcp']); assert.match(asked()[0].messages[1].content, /sky:\n- weather: Tells the weather/); assert.ok(asked()[0].tools.some((t) => t.function.name === 'mcp')); assert.ok(c.items.some((i) => /broken did not start/.test(i.text)));
  const m = c.messages.filter((x) => x.role === 'tool').map((x) => x.content); assert.match(m[0], /"city"[\s\S]*needs city/); assert.equal(m[1], 'Sunny in Rome today'); assert.equal(m[2], 'Error: no city'); closeAll();
  const web = http.createServer((r, s) => { let b = ''; r.on('data', (d) => (b += d)).on('end', () => { const x = JSON.parse(b); if (x.id === undefined) return s.writeHead(202).end(); const result = x.method === 'initialize' ? {} : x.method === 'tools/list' ? { tools: [{ name: 'ping' }] } : { content: [{ type: 'text', text: `pong ${r.headers['mcp-session-id']}` }] }; s.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 's1' }).end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: x.id, result })}\n\n`); }); });
  await new Promise((r) => web.listen(0, '127.0.0.1', r)); const d = C.create(project('mcp2').dir); await C.send(d.id, `/mcp add far http://127.0.0.1:${web.address().port}/mcp`); assert.match(last(d).text, /✓ far: ping/);
  plan({ calls: [['mcp', { server: 'far', tool: 'ping' }]] }, { say: 'ok' }); await talk(d, 'ping'); assert.equal(told(), 'pong s1'); await C.send(d.id, '/mcp remove far'); assert.ok(!fs.readFileSync(CUSTOM, 'utf8').includes('far')); web.close();
});
test('background commands run on, can be read and stopped', async () => {
  const p = project('tasks', { ...FILES, 'serve.js': "import http from 'node:http';\nhttp.createServer((q, r) => r.end('hello')).listen(0, function () { console.log('port ' + this.address().port); });\n" }), c = C.create(p.dir, 'ask'); plan({ calls: [['run', { command: 'node serve.js', background: true }]] }, { say: 'It runs.' });
  const q = await talk(c, 'start it'); assert.equal(q[0].title, 'Run this in the background?'); const id = tasksOf(c.id)[0].id, port = told().match(/port (\d+)/)[1]; assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), 'hello');
  plan({ calls: [['background', { id }], ['background', { id, stop: true }]] }, { say: 'ok' }); await talk(c, 'stop it'); assert.match(asked()[1].messages.at(-2).content, /Still running/); assert.equal(tasksOf(c.id)[0].state, 'stopped'); await assert.rejects(fetch(`http://127.0.0.1:${port}`));
  const other = C.create(project('tasks2').dir); plan({ calls: [['background', { id }]] }, { say: 'ok' }); await talk(other, 'peek'); assert.match(told(), /no background command/); stopTasks();
});
test('the web is asked first, and nothing on this Mac or network can be opened', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.4', '169.254.1.1', '172.20.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '0.0.0.0', '100.64.0.1']) assert.ok(isPrivate(ip), ip); for (const ip of ['93.184.216.34', '2606:2800:220:1::1']) assert.ok(!isPrivate(ip), ip);
  assert.throws(() => checkUrl('file:///etc/passwd')); assert.throws(() => checkUrl('https://a:b@example.com')); await assert.rejects(page('http://localhost:4317/api/state'), /your own network/); await assert.rejects(page('http://127.0.0.1/'), /your own network/);
  assert.equal(toText('<nav>x</nav><h2>Hi &amp; bye</h2><p>One<br>two</p><script>bad()</script><pre>a\n  b</pre><ul><li>q</li></ul>'), '## Hi & bye\nOne\ntwo\n```\na\n  b\n```\n- q');
  assert.deepEqual(results('<div><a rel="x" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnodejs.org%2Fapi&amp;rut=1">Node <b>docs</b></a><a class="result__snippet" href="x">All about it</a></div>'), [{ title: 'Node docs', url: 'https://nodejs.org/api', text: 'All about it' }]);
  const c = C.create(project('web').dir, 'edits'); plan({ calls: [['web_search', { query: 'secret words' }], ['web_fetch', { url: 'http://localhost/x' }]] }, { say: 'ok' }); const q = await talk(c, 'look it up', () => 'say:no internet'); assert.equal(q[0].command, 'secret words'); assert.equal(q.length, 2); assert.match(told(), /said no\. They wrote: no internet/);
});
test('the typed commands do what they say', async () => {
  const p = project('typed'), c = C.create(p.dir), n = (t) => Promise.resolve(C.send(c.id, t)).then((r) => r ?? last(c).text); assert.match(await n('/help'), /\/compact {2}[\s\S]*\/mcp/); assert.throws(() => C.send(c.id, '/nothing'), /no command \/nothing/);
  await n('# always use tabs'); await n('# and be kind'); assert.equal(p.read('AGENTS.md'), '## Remember\n\n- always use tabs\n- and be kind\n'); assert.match(await n('/memory'), /always use tabs/); C.undo(c.id); assert.ok(!p.read('AGENTS.md').includes('kind'));
  C.send(c.id, '! echo hi > typed.txt; cat typed.txt'); await c.live.done; assert.equal(last(c).state, 'done'); assert.match(last(c).result, /^hi\n\[It changed this file: typed\.txt \(new\)\]/); plan({ say: 'I saw it.' }); await talk(c, 'did you see?'); assert.match(told(), /ran this command themselves\]\n\$ echo hi/);
  await n('/diff'); assert.ok(c.items.some((i) => i.kind === 'change' && i.file === 'typed.txt')); assert.match(await n('/context'), /% full/); assert.match(await n('/doctor'), /✓ The sandbox keeps commands inside/); assert.match(await n('/map'), /No code|sum\(a, b\)|There is no code/); await n('/rename Better name'); assert.equal(c.title, 'Better name'); assert.match(await n('/permissions'), /./); assert.match(await n('/usage'), /Cost: nothing/);
  await n('/export'); assert.match(p.read(`chat-${c.id}.md`), /\*\*You:\*\* did you see\?[\s\S]*I saw it\./); assert.ok((await C.send(c.id, '/clear')).id); assert.throws(() => C.send(c.id, '/loop 1s x'), /30 seconds/); plan({ say: 'Looped.' }); await n('/loop 30s say it'); await wait(() => last(c).text === 'Looped.'); assert.equal(C.summary(c).loop, 'say it'); C.stop(c.id); assert.equal(C.summary(c).loop, '');
  assert.match(noted(p.dir, 'x').after, /tabs\n- x\n$/); plan({ say: 'No bugs.' }); await talk(c, '/review'); assert.match(told(), /git diff/); await n('/style short'); const d = C.create(p.dir); plan({ say: 'ok' }); await talk(d, 'hi'); assert.match(asked()[0].messages[0].content, /as few words as possible/); saveSettings({ style: 'normal' });
});
test('the terminal version answers, asks and goes on with a chat', async () => {
  const p = project('cli'), home = fs.mkdtempSync(path.join(temp, 'clihome-')), port = 4700 + (process.pid % 900), cli = path.join(import.meta.dirname, '../src/code/cli.js'); fs.mkdirSync(path.join(home, 'bin'));
  for (const f of fs.readdirSync(bin)) fs.copyFileSync(path.join(bin, f), path.join(home, 'bin', f)); const env = { ...process.env, PATCHLING_HOME: home, PATCHLING_CODE_PORT: String(port), PATCHLING_CODE_ALONE: '1', PATCHLING_TURNS: path.join(home, 'turn'), NODE_TEST_CONTEXT: '' };
  fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ model: settings.model, memoryCapGB: settings.memoryCapGB, idleSeconds: 60, maxSteps: 60, maxContext: 32000, mode: 'ask' }));
  const run = (args, input = '') => new Promise((ok) => { const c = spawn(process.execPath, [cli, ...args], { cwd: p.dir, env }); let out = '', err = ''; c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (err += d)); c.on('exit', (code) => ok({ code, out, err })); if (typeof input === 'string') c.stdin.end(input); else input(c, () => out); });
  assert.match((await run(['--help'])).out, /--output-format/); assert.equal((await run(['--nope'])).code, 2); const planFile = path.join(bin, 'plan.json');
  const steps = (...x) => { plan(...x); fs.copyFileSync(planFile, path.join(home, 'bin', 'plan.json')); };
  steps({ calls: [FIX] }, { say: 'All fixed.' }); let r = await run(['-p', 'fix sum', '--mode', 'edits', '--output-format', 'json']); const j = JSON.parse(r.out); assert.equal(j.result, 'All fixed.', r.err); assert.deepEqual(j.changed, ['sum.js']); assert.match(p.read('sum.js'), /a \+ b/);
  steps({ calls: [['run', { command: 'npm test' }]] }, { say: 'x' }); r = await run(['-p', 'test it']); assert.equal(r.code, 0); // nobody there to say yes, so it was not run
  steps({ say: 'Piped \x1b[31mfine.' }); r = await run(['-p'], 'what is this'); assert.equal(r.out.trim(), 'Piped [31mfine.');
  steps({ calls: [['write_file', { path: 'new.txt', content: 'hi\n' }]] }, { say: 'Made it.' }); let at = 0;
  r = await run(['-c', 'make a file'], (c, got) => { const t = setInterval(() => { if (at === 0 && /Pick a number/.test(got())) { at = 1; c.stdin.write('1\n'); } else if (at === 1 && /Made it\.\n[\s\S]*> $/.test(got())) { at = 2; clearInterval(t); c.stdin.write('/exit\n'); } }, 50); c.on('exit', () => clearInterval(t)); });
  assert.match(r.out, /what is this[\s\S]*Make new\.txt\?[\s\S]*1 {2}Yes[\s\S]*Made it\./); assert.equal(p.read('new.txt'), 'hi\n');
});
test('a model that will not plan is made to, and a broken file does not count as done', async () => {
  const p = project('stubborn', { ...FILES, 'a.js': 'export const a = 1;\n' }), c = C.create(p.dir, 'plan'); plan({ calls: [FIX] }, { calls: [FIX] }, { say: '1. Change sum.js.' }); await talk(c, 'fix sum', () => 'no'); const a = asked();
  assert.match(a[1].messages.at(-1).content, /Write your plan as your answer now/); assert.equal(a[1].tool_choice, undefined); assert.match(a[2].messages.at(-1).content, /Answer in words/); assert.equal(a[2].tool_choice, 'none'); assert.equal(p.read('sum.js'), FILES['sum.js']);
  plan(...Array(9).fill({ calls: [FIX] })); await talk(c, 'again', () => 'no'); assert.match(last(c).text, /did not get to a plan/); assert.equal(asked().length, 5);
  const d = C.create(p.dir, 'edits'), bad = ['write_file', { path: 'b.js', content: 'const b = (;\n' }]; plan({ calls: [bad] }, { say: 'All done!' }, { calls: [['edit_file', { path: 'b.js', old_text: '(;', new_text: '1;' }]] }, { say: 'Now it is.' }); await talk(d, 'make b');
  assert.match(asked()[2].messages.at(-1).content, /not done: b\.js cannot be read as code/); assert.equal(p.read('b.js'), 'const b = 1;\n'); assert.equal(last(d).text, 'Now it is.');
  plan({ calls: [['write_file', { path: 'c.js', content: 'const c = (;\n' }]] }, { say: 'Done.' }, { say: 'Done!' }, { say: 'Done!!' }); await talk(d, 'make c'); assert.equal(last(d).kind, 'error'); assert.match(last(d).text, /c\.js still has a mistake/);
});
test('an answer wrapped in JSON is shown as words', async () => {
  const c = C.create(project('json').dir); plan({ say: '{\n "plan": "x",\n "output": "Hello.\\n\\n1. **One** \\"q\\"' }); await talk(c, 'hi'); assert.equal(last(c).text, 'Hello.\n\n1. **One** "q"'); assert.equal(c.messages.at(-1).content, last(c).text);
  for (const x of ['{ "a": 1 }', 'Use {"output": "x"} here.', 'plain']) assert.equal(C.unwrap(x), x);
});
test('it only says Thinking while the model really thinks', async () => {
  const c = C.create(project('label').dir), watch = async () => { const seen = []; const t = setInterval(() => { const d = C.view(c.id).chat.doing; if (d && seen.at(-1) !== d) seen.push(d); }, 10); await talk(c, 'hi'); clearInterval(t); return seen.filter((d) => !['Working', 'Loading the model'].includes(d)); };
  plan({ wait: 150, slow: 1, say: 'Hello to you there.' }); assert.deepEqual(await watch(), ['Reading the chat', 'Writing']);
  plan({ wait: 150, slow: 1, thought: 'Hm.', say: 'Hello to you there.' }); assert.deepEqual(await watch(), ['Reading the chat', 'Thinking', 'Writing']);
});
test('a program that opens a window gets a button, and the model is told what really happened', async () => {
  borrowed.check = async () => false;
  // It ends like a real one does in the sandbox the first time, and stays open once it was allowed.
  const files = { ...FILES, 'game.sh': '# uses pygame\nif [ -f ran ]; then echo ready; sleep 3.6; echo clicked wrong >&2; sleep 30; fi\ntouch ran\nkill -ABRT $$\n', 'plain.sh': 'kill -ABRT $$\n' };
  const p = project('window', files), c = C.create(p.dir, 'edits'); // the commands are allowed here, so only their windows are asked about
  settings.allowed = { ...settings.allowed, [c.folder]: ['sh game.sh','sh plain.sh'] };
  
  plan({ calls: [['run', { command: 'sh game.sh' }]] }, { say: 'It is open.' }); let q = await talk(c, 'start the game');
  assert.deepEqual(q.map((x) => [x.kind, x.options, x.always]), [['window', ['Open It'], 'Always Open Them Here']]); assert.match(told(), /Its window is open now, as b\d+\..*Do not start it again[^]*ready/); assert.equal(tasksOf(c.id).at(-1).state, 'running');
  // What it prints while it is used reaches the model with the next message.
  await new Promise((r) => setTimeout(r, 900)); plan({ say: 'I see.' }); await talk(c, 'it does nothing'); assert.match(told(), /While the person used the window of b\d+ \(sh game\.sh\)[^]*clicked wrong[^]*it does nothing/); stopTasks();
  // When this engine was started by something that may control the Mac, a window would get that right too, so none is opened.
  borrowed.check = async () => true; fs.rmSync(path.join(p.dir, 'ran')); plan({ calls: [['run', { command: 'sh game.sh', window: true }]] }, { say: 'x' }); await talk(c, 'now?'); assert.match(told(), /would get the same right/); assert.ok(!fs.existsSync(path.join(p.dir, 'ran'))); fs.writeFileSync(path.join(p.dir, 'ran'), ''); borrowed.check = async () => false;
  // No is no, and is not taken for a mistake in the code. Allowing one command does not allow its window.
  fs.rmSync(path.join(p.dir, 'ran')); plan({ calls: [['run', { command: 'sh game.sh', window: true }]] }, { say: 'x' }); q = await talk(c, 'again', () => 'no'); assert.equal(q.length, 1); assert.match(c.messages.filter((m) => m.role === 'tool').at(-1).content, /says nothing about the code/); assert.ok(!fs.existsSync(path.join(p.dir, 'ran')));
  assert.equal(decide('edits', 'run', { command: 'make', window: true }, ['make']), 'ask'); assert.equal(decide('plan', 'run', { command: 'make', window: true }), 'planning');
  // Another program that ends that way is not asked about, only explained. In the background it is noticed too.
  plan({ calls: [['run', { command: 'sh plain.sh' }]] }, { say: 'x' }); assert.equal((await talk(c, 'plain')).length, 0); assert.match(told(), /window set to true/);
  plan({ calls: [['run', { command: 'sh game.sh', background: true }]] }, { say: 'x' }); assert.deepEqual((await talk(c, 'behind')).map((x) => x.kind), ['window']); stopTasks();
});
test('files can be deleted and brought back, also when a folder it cannot read has the same command', async () => {
  const home = fs.realpathSync(os.homedir()); assert.equal(reachable(`${home}/nowhere/bin:/usr/bin:${home}/.cargo/bin::${temp}`), `/usr/bin:${home}/.cargo/bin:${temp}`); assert.equal(reachable(`${home}/p/bin:/bin`, [`${home}/p`]), `${home}/p/bin:/bin`);
  const p = project('gone', { ...FILES, 'old/a.txt': 'one\n', 'old/b.txt': 'two\n' }), c = C.create(p.dir); C.setMode(c.id, 'auto');
  plan({ calls: [['run', { command: 'rm check.js' }]] }, { say: 'Gone.' }); assert.equal((await talk(c, 'delete check.js')).length, 0); assert.ok(!fs.existsSync(path.join(p.dir, 'check.js'))); assert.match(told(), /exit code 0[^]*check\.js \(deleted\)/);
  plan({ calls: [['run', { command: 'rm -rf old' }]] }, { say: 'Gone.' }); assert.equal((await talk(c, 'delete old')).length, 0); assert.ok(!fs.existsSync(path.join(p.dir, 'old/a.txt')));
  await C.undo(c.id); assert.equal(p.read('old/b.txt'), 'two\n');
});
