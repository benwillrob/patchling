// The whole way from an issue to a fix, with a scripted model in place of a real one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { HOME, WORK, settings } from '../src/config.js';
import { solve } from '../src/agent.js';
import { unload } from '../src/model.js';
import { useKey, forgetKey } from '../src/second.js';

const bin = path.join(HOME, 'bin'); fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(bin, 'fake.gguf'), 'x');
fs.writeFileSync(path.join(bin, 'llama-server'), `#!/usr/bin/env node
const http = require('http'), port = process.argv[process.argv.indexOf('--port') + 1], fs = require('fs'), plan = JSON.parse(fs.readFileSync(__dirname + '/plan.json', 'utf8')), used = {};
http.createServer((q, r) => { let s = ''; q.on('data', (d) => s += d).on('end', () => {
  if (q.url !== '/v1/chat/completions') return r.end('{}');
  const m = JSON.parse(s).messages, sys = m[0].content, user = m.at(-1).content;
  const rule = plan.find((p, i) => sys.startsWith(p.sys) && (!p.has || user.includes(p.has)) && (!p.once || !used[i]) && (used[i] = 1));
  fs.appendFileSync(__dirname + '/asked.log', JSON.stringify({ sys: sys.slice(0, 40), user, answer: rule?.say }) + '\\n');
  let say = rule ? rule.say : 'NONE';
  const pick = say.match(/^PICK (.+)/); if (pick) say = (user.match(new RegExp('^(\\\\d+)\\\\. .*\\\\b' + pick[1] + '\\\\b', 'm')) || [, '1'])[1] + ' - It loses the volume.';
  r.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: say }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20 } }));
}); }).listen(port, '127.0.0.1');
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`; Object.assign(settings, { model: path.join(bin, 'fake.gguf'), memoryCapGB: 8 });

const STORE = `const box = {};\nexport const state = { name: 'a', volume: 1 };\n\nexport function save() {\n  box.data = {\n    name: state.name,\n  };\n}\n\nexport function reset() {\n  state.name = 'a';\n  state.volume = 1;\n}\n\nexport function load() {\n  const data = box.data;\n  state.name = data.name;\n}\n`;
const SAVE = 'PROBLEM: x\nCHANGE: Saves the volume.\n```js\nexport function save() {\n  box.data = {\n    name: state.name,\n    volume: state.volume,\n  };\n}\n```', LOAD = 'PROBLEM: x\nCHANGE: Loads the volume.\n```js\nexport function load() {\n  const data = box.data;\n  state.name = data.name;\n  state.volume = data.volume ?? 1;\n}\n```';
async function run(name, plan, store = STORE, issue = { title: 'Volume resets after reload', body: 'The volume is not kept by `save` and `load`.' }, more = {}) {
  const dir = path.join(WORK, name), repo = path.join(dir, 'repo'), log = []; fs.mkdirSync(repo, { recursive: true });
  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  fs.writeFileSync(path.join(repo, 'store.js'), store); fs.writeFileSync(path.join(repo, 'package.json'), '{"type":"module"}');
  for (const [f, text] of Object.entries(more.files || {})) fs.writeFileSync(path.join(repo, f), text);
  git('init', '-q'); git('add', '.'); git('-c', 'user.name=a', '-c', 'user.email=a@example.com', 'commit', '-qm', 'one');
  fs.writeFileSync(path.join(bin, 'plan.json'), JSON.stringify(plan)); fs.writeFileSync(path.join(bin, 'asked.log'), ''); unload();
  const changed = async () => { git('add', '-A'); return git('diff', '--cached', '--name-only'); };
  const res = await solve({ dir, issue: { number: 1, ...issue }, files: ['store.js', 'package.json', ...Object.keys(more.files || {})], testCommand: more.command || '', signal: new AbortController().signal,
    log: (kind, text) => log.push(text), gate: async () => {}, paused: () => false, warn() {}, changed, proves: async () => !!more.test && fs.readFileSync(path.join(repo, more.test), 'utf8').includes("test('saves'"),
    reset: async () => { git('reset', '-q', '--hard', 'HEAD'); git('clean', '-fdq'); }, save: async () => { await changed(); return git('write-tree').trim(); },
    restore: async (t) => { git('reset', '-q', '--hard', 'HEAD'); git('read-tree', '--reset', '-u', t); }, diff: async () => { await changed(); return git('diff', '--cached'); },
    combine: async (p) => { const f = path.join(dir, 'p'); fs.writeFileSync(f, p); try { git('apply', '--check', f); git('apply', f); return true; } catch { return false; } } });
  await changed(); unload();
  return { res, log, code: fs.readFileSync(path.join(repo, 'store.js'), 'utf8') };
}
const start = [{ sys: 'You write a few lines', say: 'CANNOT: not here.' }, { sys: 'You check one piece of code', say: 'It keeps values.\nYES' }];
const both = (r) => /volume: state\.volume/.test(r.code) && /state\.volume = data\.volume/.test(r.code);

test('a fix with two halves is completed in the second place', async () => {
  const r = await run('two', [...start, { sys: 'You find the piece', has: 'Still missing', say: 'PICK load' }, { sys: 'You find the piece', say: 'PICK save' },
    { sys: 'You fix one bug by rewriting', has: 'Write only what is still missing', say: LOAD }, { sys: 'You fix one bug by rewriting', say: SAVE },
    { sys: 'You check whether a code change', say: 'ASKED: keep it\nDOES: Keeps the volume.\nVERDICT: YES' }, { sys: 'You check whether a bug fix is finished', once: true, say: 'MISSING: load never reads the saved volume.' }, { sys: 'You check whether a bug fix is finished', say: 'DONE' }]);
  assert.ok(both(r), r.log.join('\n')); assert.equal(r.res.confirmed, 'review'); assert.match(r.res.changes, /Saves the volume.*Loads the volume/);
});
test('two changes that were each not enough are tried together', async () => {
  const r = await run('halves', [...start, { sys: 'You find the piece', once: true, say: 'PICK save' }, { sys: 'You find the piece', say: 'PICK load' },
    { sys: 'You fix one bug by rewriting', has: 'Rewrite this piece of store.js:\n```\nexport function save', say: SAVE }, { sys: 'You fix one bug by rewriting', say: LOAD },
    { sys: 'You check whether a code change', once: true, say: 'ASKED: keep it\nDOES: Only stores a value nobody reads.\nVERDICT: NO' }, { sys: 'You check whether a code change', once: true, say: 'ASKED: keep it\nDOES: Reads a value nobody stores.\nVERDICT: NO' },
    { sys: 'You check whether a code change', say: 'ASKED: keep it\nDOES: Keeps the volume.\nVERDICT: YES' }, { sys: 'You check whether a bug fix is finished', say: 'DONE' }]);
  assert.ok(both(r), r.log.join('\n')); assert.equal(r.res.confirmed, 'review');
});
test('a finished fix in one place stays in one place', async () => {
  const r = await run('one', [...start, { sys: 'You find the piece', say: 'PICK save' }, { sys: 'You fix one bug by rewriting', say: SAVE },
    { sys: 'You check whether a code change', say: 'ASKED: keep it\nDOES: Keeps the volume.\nVERDICT: YES' }, { sys: 'You check whether a bug fix is finished', say: 'DONE' }]);
  assert.equal(r.res.confirmed, 'review'); assert.ok(!/data\.volume/.test(r.code) && /volume: state\.volume/.test(r.code));
});

const NUM = `export function toTemplate(text) {\n  let n = 0;\n  return text.replace(/\\d+/g, () => (++n === 1 ? '{number}' : '{number' + n + '}'));\n}\n\nexport function variablesOf(template) {\n  return template.match(/\\{\\w+\\}/g) || [];\n}\n`;
const VERSIONS = { title: 'Versions become several arguments', body: '`toTemplate` turns `bump to 1.2.3` into `bump to {number}.{number2}.{number3}`.\n\n**Expected:** one argument, such as `{version}`.' };
const rewritten = (say) => ({ sys: 'You fix one bug by rewriting', say: `PROBLEM: x\nCHANGE: Uses one argument.\n\`\`\`js\nexport function toTemplate(text) {\n${say}\n}\n\`\`\`` });
const versions = (fix, fair) => [{ sys: 'You write a few lines', say: "```\nexpect(toTemplate('bump to 1.2.3'), 'bump to {number}');\n```" }, { sys: 'You check one piece of code', say: 'It fills in arguments.\nYES' }, { sys: 'You find the piece', say: 'PICK toTemplate' },
  rewritten(fix), { sys: 'You compare what a program does', say: fair }, { sys: 'You check whether a code change', say: 'ASKED: one argument\nDOES: Gives one argument.\nVERDICT: YES' }, { sys: 'You check whether a bug fix is finished', say: 'DONE' }];
const GOOD = "  return text.replace(/\\d+(\\.\\d+)+/g, '{version}');";
test('a good fix is not rejected because the check expected another name', async () => {
  const r = await run('name', versions(GOOD, 'It asks for one argument. YES'), NUM, VERSIONS);
  assert.equal(r.res.confirmed, 'review', r.log.join('\n')); assert.match(r.code, /\{version\}/); assert.match(r.log.join('\n'), /The check may be wrong/);
});
test('a fix that changes nothing, or gives another wrong result, is still rejected', async () => {
  const same = await run('same', versions("  let n = 0;\n  return text.replace(/[0-9]+/g, () => (++n === 1 ? '{number}' : '{number' + n + '}'));", 'YES'), NUM, VERSIONS);
  assert.equal(same.res.confirmed, 'doubt', same.log.join('\n')); assert.match(same.log.join('\n'), /The bug still happens/);
  const wrong = await run('wrong', versions("  return text.replace(/\\d+/g, '{x}');", 'It asks for one argument. NO'), NUM, VERSIONS);
  assert.equal(wrong.res.confirmed, 'doubt', wrong.log.join('\n'));
});
test('the model is told at once when its change leaves the bug as it was', async () => {
  const plan = versions(GOOD, 'YES'), same = { ...rewritten("  let n = 0;\n  return text.replace(/[0-9]+/g, () => (++n === 1 ? '{number}' : '{number' + n + '}'));"), once: true };
  const r = await run('again', [same, ...plan], NUM, VERSIONS);
  assert.equal(r.res.confirmed, 'review', r.log.join('\n')); assert.match(r.code, /\{version\}/);
  assert.match(fs.readFileSync(path.join(bin, 'asked.log'), 'utf8'), /It did not fix the bug[^]*got 'bump to \{number\}/);
});
test('a change that fixes part of the bug stays while the rest is added', async () => {
  const code = `export function toTemplate(text) {\n  return text.replace(/\\d+/g, '#');\n}\n\nexport function variablesOf(template) {\n  return template.match(/#/g) || [];\n}\n`;
  const one = "  text = text.replace(/\\d+\\.\\d+\\.\\d+/g, '{version}');", two = "  text = text.replace(/\\d+-\\d+-\\d+/g, '{date}');", end = "  return text.replace(/\\d+/g, '#');";
  const plan = [{ sys: 'You write a few lines', say: "```\nexpect(toTemplate('to 1.2.3'), 'to {version}');\nexpect(toTemplate('on 2026-12-28'), 'on {date}');\n```" },
    { ...rewritten(`${one}\n${two}\n${end}`), has: 'Keep it.' }, ...versions(`${one}\n${end}`, 'YES').slice(1)];
  const r = await run('part', plan, code, VERSIONS);
  assert.equal(r.res.confirmed, 'bug', r.log.join('\n')); assert.match(r.code, /\{version\}[^]*\{date\}/);
  // When nothing better follows, the part that works is still what a person gets to see.
  const half = await run('half', [plan[0], { sys: 'You fix one bug by rewriting', has: 'Keep it.', say: 'I cannot.' }, ...plan.slice(2)], code, VERSIONS);
  assert.match(half.code, /\{version\}/); assert.equal(half.res.confirmed, 'doubt', half.log.join('\n'));
});
test('a fix that is close gets one more try, and stands when that is not better', async () => {
  const check = { sys: 'You write a few lines', say: "```\nexpect(toTemplate('bump to 1.2.3'), 'bump to {version}');\n```" }, near = "  return text.replace(/\\d+(\\.\\d+)*/g, '{number}');", rest = versions(near, 'YES').slice(1);
  const exact = await run('exact', [check, { ...rewritten(GOOD), has: 'it changed the result' }, ...rest], NUM, VERSIONS);
  assert.equal(exact.res.confirmed, 'bug', exact.log.join('\n')); assert.match(exact.code, /\{version\}/);
  const worse = await run('worse', [check, { ...rewritten("  return text.replace(/\\d/g, '{x}');"), has: 'it changed the result' }, ...rest], NUM, VERSIONS);
  assert.equal(worse.res.confirmed, 'review', worse.log.join('\n')); assert.match(worse.code, /'\{number\}'\)/);
});

const YES = [{ sys: 'You check whether a code change', say: 'ASKED: keep it\nDOES: Keeps the volume.\nVERDICT: YES' }, { sys: 'You check whether a bug fix is finished', say: 'DONE' }];
test('a change that could not be used is tried again in the same place', async () => {
  const bad = { sys: 'You fix one bug by rewriting', once: true, say: 'I cannot.' }, pick = { sys: 'You find the piece', once: true, say: 'PICK save' };
  const r = await run('stay', [...start, pick, { sys: 'You find the piece', say: 'PICK load' }, bad, { ...bad }, { ...bad }, { sys: 'You fix one bug by rewriting', say: SAVE }, ...YES]);
  assert.match(r.code, /volume: state\.volume/, r.log.join('\n')); assert.equal(r.res.confirmed, 'review'); assert.match(r.log.join('\n'), /still here/);
  assert.equal(r.log.filter((l) => /^Picked/.test(l)).length, 1);
});
test('it moves on when the model says the cause is not there', async () => {
  const bad = { sys: 'You fix one bug by rewriting', has: 'Rewrite this piece of store.js:\n```\nexport function save', say: 'I cannot.' };
  const r = await run('leave', [start[0], { sys: 'You check one piece of code', has: 'did not work', say: 'It keeps values.\nNO, load reads them.' }, start[1], { sys: 'You find the piece', once: true, say: 'PICK save' }, { sys: 'You find the piece', say: 'PICK load' }, bad, { sys: 'You fix one bug by rewriting', say: LOAD }, ...YES]);
  assert.match(r.code, /state\.volume = data\.volume/, r.log.join('\n')); assert.match(r.log.join('\n'), /not here after all/);
});
test('after two tries in one place it still looks elsewhere', async () => {
  const no = { sys: 'You check whether a code change', once: true, say: 'ASKED: keep it\nDOES: Only stores a value nobody reads.\nVERDICT: NO' }, first = 'Rewrite this piece of store.js:\n```\nexport function save';
  const r = await run('twice', [...start, { sys: 'You find the piece', once: true, say: 'PICK save' }, { sys: 'You find the piece', say: 'PICK load' }, { sys: 'You fix one bug by rewriting', has: first, once: true, say: SAVE },
    { sys: 'You fix one bug by rewriting', has: first, say: SAVE.replace('volume: state.volume', 'volume: +state.volume') }, { sys: 'You fix one bug by rewriting', say: LOAD }, no, { ...no }, ...YES]);
  assert.match(r.code, /state\.volume = data\.volume/, r.log.join('\n')); assert.equal(r.log.filter((l) => /^Picked/.test(l)).length, 2);
});
const TESTED = { command: 'node --test', files: { 'store.test.js': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { reset } from './store.js';\ntest('resets', () => { reset(); assert.ok(1); });\n" }, test: 'store.test.js' };
const ONE = [...start, { sys: 'You find the piece', say: 'PICK save' }, { sys: 'You fix one bug by rewriting', say: SAVE }, { sys: 'You check whether a code change', say: 'ASKED: keep it\nDOES: Keeps the volume.\nVERDICT: YES' }, { sys: 'You check whether a bug fix is finished', say: 'DONE' }];
test('a test that forgot its imports gets them, and then proves the fix', async () => {
  const r = await run('forgets', [...ONE, { sys: 'You write one short test', say: "```js\ntest('saves', () => { reset(); save(); assert.equal(state.volume, 1); });\n```" }], STORE, undefined, TESTED), log = r.log.join('\n');
  assert.match(log, /did not import save, so that is added: import \{ save \} from '\.\/store\.js'/); assert.match(log, /did not import state/); assert.doesNotMatch(log, /taken out again/); assert.equal(r.res.confirmed, 'test', log);
});
test('a test that crashes does not count against the fix, a wrong result does', async () => {
  const crash = await run('crashes', [...ONE, { sys: 'You write one short test', say: "```js\ntest('saves', () => { nothingLikeIt(); assert.ok(1); });\n```" }], STORE, undefined, TESTED), log = crash.log.join('\n');
  assert.match(log, /could not run properly, which says nothing about the fix/); assert.notEqual(crash.res.confirmed, 'against'); assert.notEqual(crash.res.confirmed, 'doubt', log);
  const wrong = await run('disagrees', [...ONE, { sys: 'You write one short test', say: "```js\ntest('saves', () => { reset(); assert.equal(1, 2); });\n```" }], STORE, undefined, TESTED);
  assert.match(wrong.log.join('\n'), /ran and got a wrong result with the fixed code/);
});
// Five places with the same fault, as in a report that lists them.
const FIVE = ['one', 'two', 'three', 'four', 'five'].map((n) => `export function ${n}(on) {\n  const kind = '${n}';\n  const state = on ? 'active' : '';\n  return kind + state;\n}\n`).join('\n');
const fixed = (r) => ['one', 'two', 'three', 'four', 'five'].filter((n) => new RegExp(`kind = '${n}';\\n  const state = on \\? 'pressed'`).test(r.code));
const change = (n) => ({ sys: 'You fix one bug by rewriting', has: `\`\`\`\nexport function ${n}(`, say: `PROBLEM: x\nCHANGE: Says pressed in ${n}.\n\`\`\`js\nexport function ${n}(on) {\n  const kind = '${n}';\n  const state = on ? 'pressed' : '';\n  return kind + state;\n}\n\`\`\`` });
const look = [{ sys: 'You write a few lines', say: 'CANNOT: not here.' }, { sys: 'You check one piece of code', say: 'It says active.\nYES' }], allFive = ['one', 'two', 'three', 'four', 'five'].map(change);
test('every line the report names gets its change, except where nothing is wrong', async () => {
  const r = await run('named', [...look, { sys: 'You find the piece', say: 'PICK two' }, ...allFive, { sys: 'You check whether one more place', has: "const kind = 'four'", say: 'It is only an example.\nNO, it is right already.' }, { sys: 'You check whether one more place', say: "It says active.\nYES const state = on ? 'active' : '';" },
    { sys: 'You check whether a code change', say: 'ASKED: Say pressed.\nDOES: Says pressed.\nVERDICT: YES' }, { sys: 'You check whether a bug fix is finished', say: 'DONE' }], FIVE, { title: 'Buttons say active and not pressed', body: 'These say active: `store.js:3`, `:9`, `:15`, `:21` and `:27`.' });
  assert.deepEqual(fixed(r), ['one', 'two', 'three', 'five'], r.log.join('\n')); assert.equal(r.res.confirmed, 'review'); assert.match(r.res.changes, /in two\..*in one\..*in three\..*in five\./);
});
test('a fix is added to until nothing is missing', async () => {
  const lacks = (n) => ({ sys: 'You check whether a code change', once: true, say: `ASKED: Say pressed.\nDOES: Says pressed in some.\nVERDICT: PARTLY\nMISSING: The function ${n} in store.js still says active.` });
  const r = await run('until', [...look, { sys: 'You find the pieces', has: 'The function two', say: 'PICK two' }, { sys: 'You find the pieces', has: 'The function three', say: 'PICK three' }, { sys: 'You find the pieces', has: 'The function five', say: 'PICK five' }, { sys: 'You find the piece', say: 'PICK one' }, ...allFive,
    lacks('two'), lacks('three'), lacks('five'), { sys: 'You check whether a code change', say: 'ASKED: Say pressed.\nDOES: Says pressed.\nVERDICT: YES' }, { sys: 'You check whether a bug fix is finished', say: 'DONE' }], FIVE, { title: 'Buttons say active and not pressed', body: 'They should say pressed.' });
  assert.deepEqual(fixed(r), ['one', 'two', 'three', 'five'], r.log.join('\n')); assert.equal(r.res.confirmed, 'review');
});
test('a place where no change works leaves the rest of the fix alone', async () => {
  const r = await run('spoiled', [...look, { sys: 'You find the piece', say: 'PICK one' }, change('one'), { sys: 'You fix one bug by rewriting', say: 'I cannot.' }, { sys: 'You check whether one more place', say: "It says active.\nYES const state = on ? 'active' : '';" },
    { sys: 'You check whether a code change', say: 'ASKED: Say pressed.\nDOES: Says pressed in one.\nVERDICT: PARTLY\nMISSING: The function two still says active.' }], FIVE, { title: 'Buttons say active and not pressed', body: 'These say active: `store.js:3` and `:9`.' });
  assert.deepEqual(fixed(r), ['one'], r.log.join('\n')); assert.notEqual(r.res.confirmed, 'review');
});
test('what Claude says is missing is added, also when the first place works', async () => {
  const real = globalThis.fetch, says = ['VERDICT: PARTLY\nMISSING: The functions two and three in store.js still say active.', 'VERDICT: YES']; let asked = 0;
  globalThis.fetch = (url, o) => (String(url).startsWith('https://api.anthropic.com') ? Promise.resolve(Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: `ASKED: Say pressed.\nDOES: Says pressed.\n${says[Math.min(asked++, 1)]}` }] })) : real(url, o));
  useKey('sk-ant-not-a-real-key-1');
  try {
    const r = await run('claude', [{ sys: 'You write a few lines', say: "```js\nexpect(one(true), 'onepressed');\n```" }, look[1], { sys: 'You find the pieces', say: '2, 3' }, { sys: 'You find the piece', say: 'PICK one' }, ...allFive], FIVE, { title: 'Buttons say active and not pressed', body: 'The functions one, two and three should say pressed.' });
    assert.deepEqual(fixed(r), ['one', 'two', 'three'], r.log.join('\n')); assert.equal(r.res.confirmed, 'bug'); assert.equal(asked, 2);
  } finally { forgetKey(); globalThis.fetch = real; }
});
test('a place that is only named to explain the problem is left alone', async () => {
  const issue = { title: 'Buttons say active and not pressed', body: 'Change `store.js:3`. The cause is in `store.js:9` and `:15`.' }, yes = { sys: 'You check whether a code change', say: 'ASKED: Say pressed.\nDOES: Says pressed.\nVERDICT: YES' }, done = { sys: 'You check whether a bug fix is finished', say: 'DONE' };
  const same = { sys: 'You fix one bug by rewriting', has: '```\nexport function three(', say: `PROBLEM: x\nCHANGE: y\n\`\`\`js\n${FIVE.split('\n\n')[2].trim()}\n\`\`\`` };
  // A yes without a line of that code, and a piece that comes back unchanged.
  const r = await run('explained', [...look, { sys: 'You find the piece', say: 'PICK one' }, same, ...allFive, { sys: 'You check whether one more place', has: "const kind = 'three'", say: "It says active.\nYES const state = on ? 'active' : '';" }, { sys: 'You check whether one more place', say: 'The page still says active.\nYES it is wrong' }, yes, done], FIVE, issue), log = r.log.join('\n');
  assert.deepEqual(fixed(r), ['one'], log); assert.match(log, /Left alone: what it wants to change is not in this code/); assert.match(log, /leaves this code as it is/); assert.equal(r.res.confirmed, 'review');
});
test('proof for one place does not confirm the others that the report names', async () => {
  const shows = { sys: 'You write a few lines', say: "```js\nexpect(one(true), 'onepressed');\n```" }, no = { sys: 'You check whether one more place', say: 'It looks fine.\nNO, it is right.' }, issue = { title: 'Buttons say active and not pressed', body: 'These say active: `store.js:3` and `:9`.' };
  const plan = [shows, look[1], { sys: 'You find the pieces', say: '2' }, { sys: 'You find the piece', say: 'PICK one' }, ...allFive, no], half = { sys: 'You check whether a code change', once: true, say: 'ASKED: Say pressed.\nDOES: Says pressed in one.\nVERDICT: PARTLY\nMISSING: The function two at store.js:9 still says active.' }, yes = { sys: 'You check whether a code change', say: 'ASKED: Say pressed.\nDOES: Says pressed.\nVERDICT: YES' };
  const r = await run('proven', [...plan, half, yes], FIVE, issue); assert.deepEqual(fixed(r), ['one', 'two'], r.log.join('\n')); assert.equal(r.res.confirmed, 'bug');
  const all = await run('enough', [...plan, yes], FIVE, issue); assert.deepEqual(fixed(all), ['one'], all.log.join('\n')); assert.equal(all.res.confirmed, 'bug');
});
