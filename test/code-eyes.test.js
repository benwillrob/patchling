// Patchling Code: looking at pictures with a second model. Scripted models stand in for both.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bin, project, plan, asked, told, talk } from './code.fake.js';
import { settings } from '../src/config.js';
import { stats } from '../src/model.js';
import * as C from '../src/code/chat.js';
import { borrowed, helperApp, release } from '../src/code/hands.js';
import { eyes, getEyes, lookAt, partOf, pickEyes } from '../src/code/eyes.js';

// A red square of 8 by 8.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAE0lEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC', 'base64');
const dir = path.join(bin, 'eyes'), SEES = path.join(dir, 'sees.gguf'), started = () => { try { return fs.readFileSync(path.join(bin, 'started.log'), 'utf8').split('\n').filter(Boolean); } catch { return []; } };
fs.mkdirSync(dir); fs.writeFileSync(SEES, 'x'); fs.writeFileSync(path.join(dir, 'mmproj-sees.gguf'), 'x');
fs.writeFileSync(path.join(bin, 'hands'), `#!${process.execPath}
const fs = require('fs'); require('readline').createInterface({ input: process.stdin }).on('line', (l) => { const q = JSON.parse(l), out = (r) => process.stdout.write(JSON.stringify({ ...r, n: q.n }) + '\\n'); fs.appendFileSync(${JSON.stringify(path.join(bin, 'hands.log'))}, l + '\\n');
  if (q.do === 'maysee') return out({ may: fs.existsSync(${JSON.stringify(path.join(bin, 'maysee'))}) }); if (q.do === 'find') return out(q.app === 'Notes' ? { name: 'Notes', id: 'com.apple.Notes', kind: '' } : q.app === 'Terminal' ? { name: 'Terminal', id: 'com.apple.Terminal', kind: '' } : { error: 'no' }); if (q.do === 'see') return out({ png: 'V0lORE9X' }); out({ may: true }); });
`, { mode: 0o755 });
process.env.PATCHLING_HANDS_PROGRAM = path.join(bin, 'hands'); test.after(release); borrowed.check = async () => false;
const see = (picture, question = 'What is it?') => ({ calls: [['see', { picture, question }]] }), urlOf = (r) => r.messages.at(-1).content?.[0]?.image_url?.url;

test('nothing is seen until the person picks a vision model', async () => {
  const p = project('eyes', { 'a.png': PNG, 'b.txt': 'hi\n' }), c = C.create(p.dir); plan({ calls: [['read_file', { path: 'a.png' }]] }, { say: 'I cannot see it.' }); await talk(c, 'what is on a.png?');
  assert.ok(!asked()[0].tools.some((t) => t.function.name === 'see')); assert.match(told(), /no vision model is picked\. The person can pick one on the Models page/); assert.equal(eyes(), '');
  await assert.rejects(pickEyes('/nowhere/x.gguf'), /no longer installed/); await assert.rejects(lookAt('x', 'y'), /no vision model is picked/); assert.throws(() => getEyes('nothing'), /Unknown model/);
  assert.equal(partOf(path.join(bin, 'fake.gguf')), ''); assert.equal(partOf(SEES), path.join(dir, 'mmproj-sees.gguf'));
});
test('the vision model takes the place of the other for one look, and the chat goes on', async () => {
  settings.eyes = SEES; const p = project('eyes2', { 'art/a.png': PNG }), c = C.create(p.dir), n = started().length; plan(see('./art/a.png', 'Which colour?'), { say: 'A red square.' }, see('art/none.png'), see('../../x.png'), { say: 'It is red.' }); await talk(c, 'what colour is it?');
  const all = asked(); assert.equal(all.length, 5); assert.match(urlOf(all[1]), /^data:image\/png;base64,iVBOR/); assert.equal(all[1].messages.at(-1).content[1].text, 'Which colour?'); assert.equal(all[1].tools, undefined); assert.equal(all[1].temperature, 0); assert.equal(all[2].temperature, 0.6);
  assert.match(all[2].messages.at(-1).content, /^The model that looked says:\nA red square\.\n\n\(It can be wrong/); assert.match(all[3].messages.at(-1).content, /There is no art\/none\.png\. Pictures in the project: art\/a\.png/); assert.match(all[4].messages.at(-1).content, /^Error: /);
  const run = started().slice(n), pics = run.filter((l) => l.includes('--mmproj ')); assert.equal(pics.length, 1); assert.match(pics[0], /-m \S*sees\.gguf .*-c 9000 .*--mmproj \S*mmproj-sees\.gguf/); assert.match(run.at(-1), /fake\.gguf .*--no-mmproj/);
  assert.ok(stats.context > 4000); assert.equal(c.items.at(-1).text, 'It is red.'); assert.ok(c.items.some((i) => i.name === 'see' && i.state === 'done' && /Which colour\?\n\nA red square/.test(i.result)));
});
test('a window it opened can be looked at once macOS allows it, and apps only when they are allowed', async () => {
  settings.eyes = SEES; settings.computer = true; const p = project('eyes3', { 'w.sh': 'sleep 20\n' }), c = C.create(p.dir); C.setMode(c.id, 'edits'); let times = 0;
  plan({ calls: [['run', { command: 'bash w.sh', window: true }]] }, see('window'), { say: 'A board.' }, see('Terminal'), see('Notes'), { say: 'A list.' }, see('b99'), { say: 'Done.' });
  const q = await talk(c, 'show it', (s) => { if (/macOS/.test(s.title) && ++times === 2) fs.writeFileSync(path.join(bin, 'maysee'), 'yes'); return 'yes'; });
  assert.deepEqual(q.map((x) => x.title), ['Let this program open a window?', 'macOS has to allow this once', 'macOS has to allow this once', 'Let it use Notes?']); assert.match(q[1].note, /Screen & System Audio Recording[^]*Show in Finder and drag it/); assert.equal(q[1].reveal, helperApp());
  const was = process.env.PATCHLING_HANDS_PROGRAM; delete process.env.PATCHLING_HANDS_PROGRAM; try { assert.match(helperApp(), /\/Helpers\/Patchling Hands\.app$/); } finally { process.env.PATCHLING_HANDS_PROGRAM = was; }
  const all = asked(), log = fs.readFileSync(path.join(bin, 'hands.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.do === 'see'); assert.match(all[1].messages.at(-1).content, /look once now: see with picture b\d+/); assert.equal(urlOf(all[2]), 'data:image/png;base64,V0lORE9X');
  assert.ok(log[0].pids.length >= 2 && log[0].pids.every(Number.isInteger)); assert.equal(log[1].id, 'com.apple.Notes'); assert.equal(log.length, 2); assert.match(all[4].messages.at(-1).content, /only be used by the person/); assert.match(all.at(-1).messages.at(-1).content, /There is no picture "b99"\. Windows open now: b\d+ \(bash w\.sh\)/);
  C.remove(c.id); settings.computer = false;
});
test('a look waits for an answer in another chat, and does not cut it off', async () => {
  settings.eyes = SEES; const p = project('eyes4', { 'a.png': PNG }), a = C.create(p.dir); plan({ say: 'This is a long answer, written slowly, to the end.', slow: true }, { say: 'Red.' });
  const first = talk(a, 'tell me something'); while (!a.items.some((i) => i.kind === 'say')) await new Promise((r) => setTimeout(r, 20)); const said = await lookAt(PNG.toString('base64'), 'What?', new AbortController().signal); await first;
  assert.equal(said, 'Red.'); assert.equal(a.items.at(-1).text, 'This is a long answer, written slowly, to the end.'); assert.ok(!a.items.some((i) => ['error', 'note'].includes(i.kind)));
  const stop = new AbortController(); plan({ say: 'Late.', wait: 3000 }); const late = lookAt('eA==', 'What?', stop.signal); setTimeout(() => stop.abort(), 600); await assert.rejects(late, /stopped|abort/); plan({ say: 'Fine.' }); await talk(a, 'still there?'); assert.equal(a.items.at(-1).text, 'Fine.');
});
test('a pasted picture is looked at with the message, can be asked about again, and goes away with its chats', async () => {
  const p = project('paste', { 'b.txt': 'hi\n' }), png = PNG.toString('base64'), done = async (c) => { while (c.live.busy) await new Promise((r) => setTimeout(r, 20)); };
  settings.eyes = ''; const c = C.create(p.dir); C.setMode(c.id, 'auto'); assert.throws(() => C.send(c.id, 'hi', [png]), /No vision model is picked/); assert.equal(c.items.length, 0);
  settings.eyes = SEES; assert.throws(() => C.send(c.id, 'hi', [Buffer.from('nope').toString('base64')]), /could not be read/); assert.throws(() => C.send(c.id, '/help', [png]), /not with a command/); assert.throws(() => C.send(c.id, 'x', Array(6).fill(png)), /at most 5/);
  plan({ say: 'A red square.' }, see('attached-1', 'How big?'), { say: 'Tiny.' }, see('attached-7'), { say: 'It is red.' }); C.send(c.id, 'what is this?', [png]); await done(c);
  const a = asked(); assert.match(urlOf(a[0]), new RegExp(png.slice(0, 40))); assert.match(a[0].messages.at(-1).content[1].text, /"what is this\?"/);
  assert.match(a[1].messages.at(-1).content, /what is this\?\n\n\[The person attached a picture, attached-1\. The vision model that looked at it says:\nA red square\./); assert.ok(urlOf(a[2])); assert.match(a[3].messages.at(-1).content, /Tiny/); assert.match(told(), /There is no picture "attached-7"[^]*Pictures the person attached: attached-1/);
  const [file] = c.items[0].pictures; assert.ok(fs.existsSync(file)); assert.equal(c.items.at(-1).text, 'It is red.');
  // Only a picture, and one that is added while it works.
  plan({ say: 'Red.' }, { calls: [['run', { command: 'sleep 1' }]] }, { say: 'Red again.' }, { say: 'Both are red.' }); C.send(c.id, '', [png]); while (c.live.doing !== 'Running sleep 1' && !c.items.some((i) => i.name === 'run' && i.state === 'running')) await new Promise((r) => setTimeout(r, 10)); C.send(c.id, 'and this one', [png]); await done(c);
  assert.ok(c.items.some((i) => i.text === 'Look at this.')); assert.match(told(), /^and this one\n\n\[The person attached a picture, attached-3\.[^]*Red again\./); assert.equal(c.items.at(-1).text, 'Both are red.');
  const d = C.fork(c.id); C.remove(c.id); assert.ok(fs.existsSync(file)); const back = C.rewind(d.id, 0); assert.deepEqual(back.pictures, [file]); plan({ say: 'Red.' }, { say: 'Ok.' }); C.send(d.id, 'again', [png]); await done(d); C.remove(d.id); assert.ok(!fs.existsSync(file));
});
