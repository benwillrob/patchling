// Patchling Code: the tests of models. Scripted models take them here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bin, plan, asked, project, talk } from './code.fake.js';
import { settings } from '../src/config.js';
import { result } from '../src/bench.js';
import * as C from '../src/code/chat.js';
import { app } from '../src/model.js';
import { BEFORE, QUESTIONS, right, TASKS } from '../src/code/exam.js';
import { keyOf, passes, startTrials, stopTrials, trials } from '../src/code/trials.js';

const dir = path.join(bin, 'eyes'), SEES = path.join(dir, 'sees.gguf'), M = { id: settings.model, name: 'Fake', needsGB: 0 }, soon = async (ok) => { for (let i = 0; i < 600 && !ok(); i++) await new Promise((r) => setTimeout(r, 25)); assert.ok(ok()); };
const gguf = (kind) => Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(30), Buffer.from('clip.projector_type'), Buffer.from([8, 0, 0, 0, kind.length, 0, 0, 0, 0, 0, 0, 0]), Buffer.from(kind), Buffer.alloc(8)]);
fs.mkdirSync(dir); fs.writeFileSync(SEES, 'x'); fs.writeFileSync(path.join(dir, 'mmproj-sees.gguf'), gguf('qwen3vl_merger'));

// One good answer to each task, to prove that its check can be passed. `edits` replace text, `files` are new.
const swap = (f, a, b) => [f, a, b], GOOD = [
  { edits: [swap('basket.js', '  items.splice(at, 1);', '  if (at >= 0) items.splice(at, 1);')] },
  { edits: [swap('dates.js', "  return days;", "  const past = month > 2 ? year : year - 1;\n  return days + Math.floor(past / 4) - Math.floor(past / 100) + Math.floor(past / 400);")] },
  { edits: [swap('scores.js', '  scores.sort();\n  const middle = Math.floor(scores.length / 2);\n  return scores[middle];', '  const s = [...scores].sort((a, b) => a - b), m = Math.floor(s.length / 2);\n  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;')] },
  { edits: [swap('todo.js', 'add(list, text) {\n  list.push({ text, done: false });', 'add(list, text, due) {\n  list.push({ text, due, done: false });'), swap('show.js', "list.map((t) => `[${t.done ? 'x' : ' '}] ${t.text}`)", "[...list].sort((a, b) => (a.due || '~').localeCompare(b.due || '~') || 0).sort((a, b) => !a.due - !b.due).map((t) => `[${t.done ? 'x' : ' '}] ${t.text}${t.due ? ` (${t.due})` : ''}`)")] },
  { files: { 'csv.js': `export function parseCSV(text) {
  const rows = []; let row = [], field = '', quoted = false, any = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') field += c; else if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; continue; }
    if (c === '"') { quoted = true; any = true; } else if (c === ',') { row.push(field); field = ''; any = true; }
    else if (c === '\\n' || (c === '\\r' && text[i + 1] === '\\n')) { if (c === '\\r') i++; row.push(field); rows.push(row); row = []; field = ''; any = false; }
    else { field += c; any = true; }
  }
  if (any) { row.push(field); rows.push(row); } return rows;
}
` } },
  { edits: [swap('users.js', 'getUser(id) {\n  return users.find((u) => u.id === id);', 'findUser(id) {\n  const user = users.find((u) => u.id === id);\n  if (!user) throw new Error("No such user: " + id);\n  return user;'), swap('users.js', "const users = [", "export const known = (id) => users.some((u) => u.id === id);\nconst users = ["),
    ...['greeting.js', 'rights.js', 'names.js'].map((f) => swap(f, "import { getUser } from './users.js';", "import { findUser, known } from './users.js';")), swap('greeting.js', 'getUser(id)', 'known(id) && findUser(id)'), swap('rights.js', "getUser(id)?.role", 'known(id) && findUser(id).role'), swap('names.js', 'ids.map((id) => getUser(id)).filter(Boolean)', 'ids.filter(known).map((id) => findUser(id))')] },
];

test('every coding task fails as it is given, and passes once it is done well', async () => {
  assert.equal(GOOD.length, TASKS.length);
  await Promise.all(TASKS.map(async (t, i) => {
    const p = project(`task${i}`, t.files, false); assert.equal(await passes(p.dir, t), false, `${t.name} passes before anything is done`);
    for (const [f, a, b] of GOOD[i].edits || []) { assert.equal(p.read(f).split(a).length, 2, `${t.name}: ${f}`); fs.writeFileSync(path.join(p.dir, f), p.read(f).replace(a, () => b)); } for (const [f, text] of Object.entries(GOOD[i].files || {})) fs.writeFileSync(path.join(p.dir, f), text);
    assert.equal(await passes(p.dir, t), true, `${t.name} cannot be passed`);
  }));
  assert.match(BEFORE, /assert/);
});
test('answers about pictures are marked fairly, and every picture is there', () => {
  const by = (n) => QUESTIONS.find((q) => q.name === n), ok = (n, a) => right(a, by(n));
  assert.ok(ok('Rows of a board', '1, 2, 7, 8')); assert.ok(ok('Rows of a board', 'Rows 1-2 and 7-8.')); assert.ok(!ok('Rows of a board', '1, 2, 3, 7, 8')); assert.ok(!ok('Something missing', '1, 2, 7, 8')); assert.ok(!ok('Something missing', '12, 18'));
  assert.ok(ok('Reading a chart', '**Wed**')); assert.ok(!ok('Reading a chart', 'Mon')); assert.ok(ok('Nothing overlaps', 'No.')); assert.ok(!ok('Nothing overlaps', 'Nothing? Yes')); assert.ok(ok('Things that overlap', 'Yes')); assert.ok(ok('Counting', 'There are 8 pawns.')); assert.ok(!ok('Counting', '16'));
  assert.ok(ok('Reading a number', '$1,284.50')); assert.ok(ok('Reading an error', '/shop/basket.js:42:27')); assert.ok(!ok('Reading an error', 'server.js, line 17')); assert.ok(ok('Ticked boxes', 'Eggs, Rice')); assert.ok(!ok('Ticked boxes', 'Eggs, Rice, Milk'));
  for (const q of QUESTIONS) { assert.ok(fs.existsSync(path.join(import.meta.dirname, '../src/code/pictures', `${q.picture}.png`)), q.picture); assert.ok(!right('', q)); }
});
test('a coding model is tested with the tools of a chat, and nothing of it stays behind', async () => {
  const before = [...C.chats.keys()], fix = GOOD[0].edits[0], said = { say: 'ok' };
  plan(said, said, said, { calls: [['read_file', { path: 'basket.js' }]] }, { calls: [['edit_file', { path: fix[0], old_text: fix[1], new_text: fix[2] }]] }, { say: 'Fixed.' }, { calls: [['run', { command: 'echo hi', window: true }]] }, { say: 'I give up.' });
  const done = startTrials('code', [M]); assert.throws(() => startTrials('code', [M]), /already running/); const p = project('waits'), c = C.create(p.dir); assert.throws(() => C.send(c.id, 'hello'), /Your models are being tested/); await done;
  const r = result(M.id); assert.equal(r.done, 1); assert.equal(r.of, TASKS.length); assert.deepEqual(r.missed, TASKS.slice(1).map((t) => t.name)); assert.ok(r.write > 0 && r.read > 0 && r.seconds > 0); assert.equal(trials.running, false); assert.equal(trials.note, '');
  const all = asked(), first = all.find((a) => a.messages.at(-1).content?.includes?.(TASKS[0].ask)); assert.deepEqual(first.tools.map((t) => t.function.name), ['list_files', 'search', 'show_code', 'read_file', 'edit_file', 'write_file', 'run']); assert.equal(first.seed, 1); assert.ok(all.some((a) => /Nobody can answer now/.test(a.messages.at(-1).content)));
  assert.deepEqual([...C.chats.keys()], [...before, c.id]); assert.ok(!fs.readdirSync(path.join(process.env.PATCHLING_HOME, 'chats')).some((f) => f.startsWith('trial'))); assert.ok(!fs.existsSync(path.join(process.env.PATCHLING_HOME, 'trial')));
  plan({ say: 'Hello.' }); await talk(c, 'hello'); assert.equal(c.items.at(-1).text, 'Hello.'); assert.equal(asked()[0].seed, undefined);
});
test('a vision model is tested without being picked, with enough detail', async () => {
  plan(...QUESTIONS.map((q, i) => ({ say: i === 3 ? 'Mon' : q.yes.join(', ') }))); await startTrials('vision', [{ id: SEES, name: 'Sees', needsGB: 0 }]);
  const r = result(keyOf('vision', SEES)); assert.equal(r.done, QUESTIONS.length - 1); assert.deepEqual(r.missed, ['Reading a chart']); assert.ok(!settings.eyes); assert.equal(app.eyes(SEES), null); assert.equal(result(SEES), null);
  const run = fs.readFileSync(path.join(bin, 'started.log'), 'utf8').split('\n').filter((l) => l.includes('sees.gguf')); assert.equal(run.length, 1); assert.match(run[0], /--mmproj \S+mmproj-sees\.gguf --image-min-tokens 1024/); assert.match(run[0], /-c 9000 /);
  fs.writeFileSync(path.join(dir, 'mmproj-sees.gguf'), gguf('muse')); settings.eyes = SEES; assert.deepEqual(app.eyes(SEES), ['--mmproj', path.join(dir, 'mmproj-sees.gguf')]); settings.eyes = '';
});
test('a test can be stopped, waits for no busy chat, and says why a model could not be tested', async () => {
  plan({ say: 'x', wait: 5000 }); const going = startTrials('vision', [{ id: SEES, name: 'Sees', needsGB: 0 }, { id: SEES, name: 'Again', needsGB: 0 }]); await soon(() => trials.at === 1); const kept = result(keyOf('vision', SEES)).at; stopTrials(); await going; assert.match(trials.note, /Stopped/); assert.equal(result(keyOf('vision', SEES)).at, kept);
  await startTrials('code', [{ ...M, needsGB: 900 }]); assert.match(result(M.id).problem, /Not enough free memory/); assert.throws(() => startTrials('code', []), /no model to test/);
  const p = project('busy'), c = C.create(p.dir); plan({ say: 'Slow.', wait: 800 }); const t = talk(c, 'hi'); assert.throws(() => startTrials('code', [M]), /A chat is still working/); await t; assert.equal(C.testing.on, false);
});
