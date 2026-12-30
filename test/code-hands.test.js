// Patchling Code: using the apps of this Mac. A small made-up app stands in for a real one, so nothing on screen is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bin, project, plan, asked, told, talk } from './code.fake.js';
import { settings } from '../src/config.js';
import * as C from '../src/code/chat.js';
import { never, serious, picture, hands, release } from '../src/code/hands.js';
import { decide } from '../src/code/rules.js';

const LOG = path.join(bin, 'hands.log'), log = () => fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)), did = () => log().filter((q) => !['find', 'may'].includes(q.do));
fs.writeFileSync(LOG, ''); fs.writeFileSync(path.join(bin, 'may'), 'yes');
fs.writeFileSync(path.join(bin, 'hands'), `#!${process.execPath}
const fs = require('fs'), rl = require('readline').createInterface({ input: process.stdin }); let count = 0, name = '', sent = '';
const apps = { notes: ['Notes', 'com.apple.Notes', ''], mail: ['Mail', 'com.apple.mail', ''], terminal: ['Terminal', 'com.apple.Terminal', ''], slow: ['Slow', 'com.example.slow', ''] };
const look = () => ({ window: 'Main', menus: ['File'], lines: ['text "Count ' + count + '"', '1 button "Add"', '2 text field "Name" = "' + name + '"', '3 button "Send"', '4 button ""', 'text "' + sent + '"', 'text "a"', 'text "b"', 'text "c"'], items: { 1: { label: 'Add', role: 'AXButton' }, 2: { label: 'Name', role: 'AXTextField' }, 3: { label: 'Send', role: 'AXButton' }, 4: { label: '', role: 'AXButton' } } });
rl.on('line', (l) => { const q = JSON.parse(l), out = (r) => process.stdout.write(JSON.stringify({ ...r, n: q.n }) + '\\n'); fs.appendFileSync(${JSON.stringify(LOG)}, l + '\\n');
  if (q.do === 'may') return out({ may: fs.existsSync(${JSON.stringify(path.join(bin, 'may'))}) }); if (q.do === 'find') { const a = apps[q.app.toLowerCase()]; return out(a ? { name: a[0], id: a[1], kind: a[2] } : { error: 'There is no app called that.' }); }
  if (q.id === 'com.example.slow') return; if (q.do === 'click' && q.number === 1) count++; if (q.do === 'click' && q.number === 3) sent = 'Sent'; if (q.do === 'click' && q.number > 4) return out({ error: 'There is no ' + q.number + ' any more.' }); if (q.do === 'type') name = q.text; if (q.do === 'menu' && !q.text.includes('>')) return out({ ...look(), menu: ['New', 'Save (greyed out)'] }); out(look()); });
`, { mode: 0o755 });
process.env.PATCHLING_HANDS_PROGRAM = path.join(bin, 'hands'); test.after(release);
const step = (a) => ['computer', a];

test('it is only there when the person turned it on, and asks once for each app', async () => {
  const p = project('hands'), c = C.create(p.dir); C.setMode(c.id, 'edits'); plan({ say: 'Hi.' }); await talk(c, 'hi'); assert.ok(!asked()[0].tools.some((t) => t.function.name === 'computer'));
  settings.computer = true; plan({ calls: [step({ app: 'Notes', do: 'look' })] }, { calls: [step({ app: 'notes', do: 'click', number: 1 })] }, { calls: [step({ app: 'Notes', do: 'click', number: 1 })] }, { calls: [step({ app: 'Notes', do: 'click', number: 1 })] }, { say: 'Done.' });
  const q = await talk(c, 'add three'); assert.deepEqual(q.map((x) => [x.kind, x.title, x.always]), [['computer', 'Let it use Notes?', 'Always Allow Notes']]);
  const said = asked().map((r) => r.messages.at(-1).content); assert.match(said[1], /^Notes, window “Main”\nMenus: File\ntext "Count 0"\n1 button "Add"/); assert.match(said[2], /This is new or different:\ntext "Count 1"\nThis is gone:\ntext "Count 0"/); assert.match(said[4], /Count 3/);
  assert.equal(C.summary(c).using, ''); assert.deepEqual(did().map((x) => x.do), ['look', 'click', 'click', 'click']); assert.equal(did()[1].was, 'Add');
  // Another chat asks again, unless it was allowed for good.
  const d = C.create(p.dir); C.setMode(d.id, 'edits'); plan({ calls: [step({ app: 'Notes', do: 'look' })] }, { say: 'x' }); assert.equal((await talk(d, 'look', () => 'always')).length, 1); const e = C.create(p.dir); plan({ calls: [step({ app: 'Notes', do: 'look' })] }, { say: 'x' }); assert.equal((await talk(e, 'look')).length, 0); settings.apps = [];
  const f = C.create(p.dir, 'edits'), before = did().length; plan({ calls: [step({ app: 'Notes', do: 'look' })] }, { say: 'x' }); await talk(f, 'look', () => 'no'); assert.equal(did().length, before);
});
test('what reaches others or cannot be undone is asked every time, with what was typed', async () => {
  const p = project('hands2'), c = C.create(p.dir); C.setMode(c.id, 'edits'); plan({ calls: [step({ app: 'Mail', do: 'look' })] }, { calls: [step({ app: 'Mail', do: 'type', number: 2, text: 'See you at five' })] }, { calls: [step({ app: 'Mail', do: 'click', number: 3 })] }, { say: 'Sent.' });
  const n = did().length, q = await talk(c, 'send it', (s) => (/Send/.test(s.title) ? 'no' : 'yes')); assert.deepEqual(q.map((x) => x.title), ['Let it use Mail?', 'Press “Send” in Mail?']); assert.match(q[1].command, /See you at five/); assert.equal(q[1].always, undefined); assert.deepEqual(did().slice(n).map((x) => x.do), ['look', 'type']);
  const mail = { id: 'com.apple.mail', kind: '' }, notes = { id: 'com.apple.Notes', kind: '' }, click = (label, more = {}, app = notes) => serious({ do: 'click' }, app, { label, role: 'AXButton', ...more });
  for (const x of ['Send', 'Delete all…', 'Buy now', 'Place Order', 'Move to Trash', 'Don’t Save', 'Sign out', '']) assert.ok(click(x), x); for (const x of ['7', 'Bold', 'All Clear', 'Next', 'Search', 'Sender']) assert.equal(click(x), '', x);
  assert.ok(click('OK', { dialog: true })); assert.equal(click('Delete', { dialog: true, cancel: true }), ''); assert.ok(serious({ do: 'key', text: 'return' }, mail)); assert.equal(serious({ do: 'key', text: 'return' }, notes), ''); assert.ok(serious({ do: 'key', text: 'return' }, notes, null, { 1: { dialog: true } })); assert.ok(serious({ do: 'key', text: 'Cmd + Q' }, notes)); assert.ok(serious({ do: 'menu', text: 'File > Delete Note' }, notes)); assert.equal(serious({ do: 'menu', text: 'File > New' }, notes), '');
});
test('some apps are never used, planning stays planning, and rules count', async () => {
  for (const id of ['com.apple.Terminal', 'com.apple.finder', 'local.patchling.code', 'com.apple.systempreferences', 'com.1password.1password', 'com.apple.Passwords', '']) assert.ok(never({ id, name: 'X', kind: '' }), id); assert.ok(never({ id: 'a', name: 'X', kind: 'public.app-category.developer-tools' })); assert.ok(never({ id: 'a', name: 'X', kind: 'public.app-category.finance' })); assert.equal(never({ id: 'com.apple.Notes', name: 'Notes', kind: '' }), '');
  assert.equal(decide('plan', 'computer', { known: true }), 'planning'); assert.equal(decide('edits', 'computer', {}), 'ask'); assert.equal(decide('auto', 'computer', {}), 'yes'); assert.equal(decide('auto', 'computer', { known: true }, [], { deny: ['computer'], ask: [], allow: [] }), 'denied');
  const c = C.create(project('hands3').dir), n = did().length; plan({ calls: [step({ app: 'Terminal', do: 'type', text: 'rm -rf ~' })] }, { say: 'x' }); assert.equal((await talk(c, 'go')).length, 0); assert.match(told(), /only be used by the person/); assert.equal(did().length, n);
});
test('numbers that are not there, a missing right and an app that hangs are told plainly', async () => {
  const c = C.create(project('hands4').dir); C.setMode(c.id, 'edits'); plan({ calls: [step({ app: 'Notes', do: 'click', number: 1 })] }, { calls: [step({ app: 'Notes', do: 'click', number: 9 })] }, { calls: [step({ app: 'Notes', do: 'menu', text: 'File' })] }, { calls: [step({ app: 'Nothing', do: 'look' })] }, { say: 'x' }); await talk(c, 'go');
  const said = asked().map((r) => r.messages.at(-1).content); assert.match(said[1], /There is no 1 yet\. Nothing was clicked\.[^]*1 button "Add"/); assert.match(said[2], /There is no 9 yet/); assert.match(said[3], /The menu has: New, Save \(greyed out\)\. Choose one with menu, such as File > New/); assert.match(said[4], /There is no app called that/);
  fs.rmSync(path.join(bin, 'may')); const n = did().length; plan({ calls: [step({ app: 'Notes', do: 'look' })] }, { say: 'x' }); let times = 0; const q = await talk(c, 'again', () => { if (++times === 2) fs.writeFileSync(path.join(bin, 'may'), 'yes'); return 'yes'; }); assert.deepEqual(q.map((x) => x.title), Array(2).fill('macOS has to allow this once')); assert.equal(did().length, n + 1); assert.equal(log().filter((x) => x.ask).length > 0, true);
  await assert.rejects(hands({ do: 'look', id: 'com.example.slow' }, 300), /did not answer in time/); assert.equal((await hands({ do: 'find', app: 'Notes' })).name, 'Notes');
  assert.match(picture({ name: 'A' }, { window: 'x', lines: ['a'] }, { window: 'x', lines: ['a'] }), /Nothing changed/); assert.match(picture({ name: 'A' }, { window: null, lines: [], menus: ['File'] }), /no window is open/);
});
