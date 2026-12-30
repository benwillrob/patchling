// A model is tried out before its first chat, and the chats follow what came out.
import './code.env.js';
process.env.PATCHLING_NO_SETUP = '';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { asked, plan, project, talk } from './code.fake.js';
import { settings } from '../src/config.js';
const S = await import('../src/code/setup.js'), C = await import('../src/code/chat.js');
const id = settings.model, reads = { calls: [['read_file', { path: 'notes.txt' }]] }, heron = { say: 'A heron.' }, list = { calls: [['todo', { items: [{ text: 'Read', status: 'todo' }] }]] };
const chat = async (name, ...answers) => { S.forget(id); const c = C.create(project(name).dir); plan(...answers, { say: 'Hello.' }); await talk(c, 'hi'); return c; }, notes = (c) => c.items.filter((i) => i.kind === 'note').map((i) => i.text);

test('a model that does well is tried once, and nothing is said about it', async () => {
  const c = await chat('well', reads, heron, list); assert.deepEqual(notes(c), []); assert.equal(c.items.at(-1).text, 'Hello.'); const r = S.setupOf(id); assert.deepEqual([r.ok, r.think, r.list, r.isNew], [true, true, true, undefined]);
  plan({ say: 'Again.' }); await talk(c, 'more'); assert.equal(asked().length, 1); assert.ok(asked()[0].tools.some((t) => t.function.name === 'todo'));
  fs.writeFileSync(id, 'another version'); assert.ok(!S.known(id));
});
test('one that only works without thinking gets none, and one that cannot fill in a list gets no list', async () => {
  const c = await chat('plain', { say: 'x' }, reads, { say: 'heron</think' + '> <|eom|> heron' }, reads, heron, { say: 'no' }, { say: 'no' }); assert.match(notes(c)[0], /thinking is off/);
  const last = asked().at(-1); assert.equal(last.chat_template_kwargs.enable_thinking, false); assert.ok(!last.tools.some((t) => t.function.name === 'todo')); assert.doesNotMatch(last.messages[0].content, /keep a list with todo/);
});
test('one that cannot use tools is named as such, and the chat goes on', async () => {
  const c = await chat('bad', { say: '1' }, { say: '2' }, { say: '3' }, { say: '4' }); assert.match(notes(c)[0], /did not manage to use a tool[^]*\/setup/); assert.equal(c.items.at(-1).text, 'Hello.');
  plan({ say: 'x' }); await talk(c, '/setup'); assert.ok(!S.known(id));
});
test('trying one out after a download makes way for a chat', async () => {
  S.forget(id); plan({ ...reads, wait: 3000 }); const alone = C.setUpNow(id).catch((e) => e); await new Promise((r) => setTimeout(r, 1200));
  const c = C.create(project('way').dir); plan(reads, heron, list, { say: 'Hello.' }); await talk(c, 'hi'); assert.ok((await alone) instanceof Error); assert.equal(c.items.at(-1).text, 'Hello.'); assert.ok(S.setupOf(id).ok);
});
