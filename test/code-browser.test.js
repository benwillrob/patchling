// It can use the project's web pages like a person, and understands tools by the names other apps give them.
import { CHROME } from './chrome.env.js';
import './code.env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { asked, plan, project, talk, temp, told } from './code.fake.js';
import { find } from '../src/code/web.js';
import { decide } from '../src/code/rules.js';
import { realName, translate } from '../src/code/names.js';
const C = await import('../src/code/chat.js'), { closeBrowsers, isOpen } = await import('../src/code/browser.js'), skip = !fs.existsSync(CHROME) && 'needs Google Chrome';
test.after(() => closeBrowsers());
const auto = (name, files) => { const p = project(name, files), c = C.create(p.dir); C.setMode(c.id, 'auto'); return [p, c]; }, does = (o) => ({ calls: [['browser', o]] });
const steps = async (c, ...all) => { const heard = []; for (const o of all) { plan(does(o), { say: 'ok' }); await talk(c, 'next'); heard.push(told()); } return heard; };

const PAGE = `<title>Shop</title><p id=n>0</p><button id=go>Add</button><input id=q placeholder="Your name"><select id=c><option>Red<option>Blue</select><label><input type=checkbox>Gift</label><button id=bad>Broken</button><button disabled>Later</button><p id=o></p><a href="two.html" target=_blank>More</a>
<script>const $ = (i) => document.getElementById(i); $('go').onclick = () => { $('n').textContent = 'count ' + (parseInt($('n').textContent.replace(/\\D/g, '')) + 1); }; $('q').onkeydown = (e) => { if (e.key === 'Enter') $('o').textContent = 'Hi ' + $('q').value; }; $('c').onchange = () => { alert('picked ' + $('c').value); }; $('bad').onclick = () => nope(); onkeydown = (e) => { if (e.key === 'ArrowLeft') $('o').textContent = 'moved left'; };</script>`;
test('it opens a page, clicks, types, picks, presses keys and hears what goes wrong', { skip }, async () => {
  const [, c] = auto('shop', { 'index.html': PAGE, 'two.html': '<h1>Second page</h1>' });
  const [none, first, add, again, typed, enter, pick, bad, off, left, wrong, more] = await steps(c, { do: 'click', number: 1 }, { do: 'open', text: 'shop/index.html' }, { do: 'click', number: 1 }, { do: 'click', text: 'add' }, { do: 'type', number: 2, text: 'Bo' }, { do: 'key', text: 'Enter' }, { do: 'type', number: 3, text: 'blue' }, { do: 'click', text: 'Broken' }, { do: 'click', text: 'Later' }, { do: 'key', text: 'left' }, { do: 'click', number: 40 }, { do: 'click', text: 'More' });
  assert.match(none, /No page is open/); assert.match(first, /Page: Shop \(index\.html\)[^]*1 button “Add”\n2 field “Your name” = “”\n3 menu “c” = “Red” of Red, Blue\n4 checkbox “Gift” \(off\)/); assert.match(add, /count 1/); assert.match(again, /count 2/); assert.match(typed, /= “Bo”/); assert.match(enter, /Hi Bo/);
  assert.match(pick, /alert: “picked Blue”/); assert.match(bad, /nope is not defined/); assert.match(off, /switched off/); assert.match(left, /moved left/); assert.match(wrong, /nothing like that[^]*1 button “Add”/); assert.match(more, /Second page/);
  plan(does({ do: 'close' }), { say: 'ok' }); await talk(c, 'close'); assert.ok(!isOpen(c.id));
});
test('its browser reaches nothing beyond the project: no internet, no other files, and no hidden ones', { skip }, async () => {
  const secret = path.join(temp, 'other.js'); fs.writeFileSync(secret, 'document.body.append("LEAKED")');
  const [, c] = auto('walls', { 'a.html': `<body>mine<script src="${secret}"></script><script>fetch('https://example.com').then(() => document.body.append('ONLINE'), () => document.body.append('offline'))</script></body>` });
  const [page, web, away, gone] = await steps(c, { do: 'open', text: 'a.html' }, { do: 'open', text: 'https://example.com' }, { do: 'open', text: '../other.html' }, { do: 'open', text: 'localhost:1' });
  assert.match(page, /mine/); assert.doesNotMatch(page, /LEAKED|ONLINE/); assert.match(web, /use web_fetch/); assert.match(away, /^Error/); assert.match(gone, /did not open/); C.remove(c.id); assert.ok(!isOpen(c.id));
  assert.equal(decide('plan', 'browser', { do: 'click' }), 'planning'); assert.equal(decide('plan', 'browser', { do: 'open' }), 'yes'); assert.equal(decide('ask', 'browser', { do: 'click' }), 'yes');
});
test('a page stuck in an endless loop does not hold everything up for ever', { skip, timeout: 45000 }, async () => {
  const [, c] = auto('loop', { 'a.html': '<button onclick="for(;;);">Go</button>' }); const [, stuck] = await steps(c, { do: 'open', text: 'a.html' }, { do: 'click', number: 1 }); assert.match(stuck, /^Error: The page does not answer/);
});
test('it is told in words what it can do, and only what it has', { skip }, async () => {
  const [, c] = auto('able'); plan({ say: 'x' }); await talk(c, 'hi'); const told = asked()[0].messages[0].content, tools = asked()[0].tools.map((t) => t.function.name); assert.match(told, /What you can do here/); assert.match(told, /You have a browser/);
  for (const n of ['run', 'browser', 'web_search', 'web_fetch', 'agent', 'background']) { assert.ok(tools.includes(n), n); assert.ok(told.includes(n), n); } assert.doesNotMatch(told, /\(see\)|\(computer\)|\(mcp\)/);
});
test('when the search site gives nothing, Stack Overflow and Wikipedia are asked', async () => {
  const seen = [], read = (own) => async (url) => { seen.push(url.hostname); if (/duckduckgo/.test(url)) return { body: own }; return { body: /stackexchange/.test(url) ? '{"items":[{"title":"Fast &quot;sieve&quot;","link":"https://stackoverflow.com/q/1","answer_count":1,"is_answered":true,"tags":["rust"]}]}' : '{"query":{"search":[{"title":"Sieve of Eratosthenes","snippet":"An <span>old</span> way"}]}}' }; };
  const r = await find('a b', undefined, read('captcha')); assert.match(r, /1\. Fast "sieve"\nhttps:\/\/stackoverflow\.com\/q\/1\nStack Overflow, 1 answer, solved\. rust\n\n2\. Sieve of Eratosthenes\nhttps:\/\/en\.wikipedia\.org\/wiki\/Sieve_of_Eratosthenes\nWikipedia\. An old way/); assert.equal(seen.length, 3);
  seen.length = 0; assert.match(await find('x', undefined, read('<a class="result__a" href="https://a.b/">Hit</a>')), /1\. Hit/); assert.deepEqual(seen, ['html.duckduckgo.com']); await assert.rejects(find('x', undefined, async () => { throw new Error('Is this Mac online?'); }), /online/);
});
test('tools go by the names other apps use', async () => {
  const [p, c] = auto('names', { 'a.txt': 'one\ntwo\n' });
  plan({ calls: [['Read', { file_path: path.join(p.dir, 'a.txt') }], ['str_replace', { path: 'a.txt', old_str: 'two', new_str: 'three' }], ['grep_search', { query: 'three' }], ['create_file', { file_path: 'b.txt', contents: 'new\n' }], ['TodoWrite', { todos: [{ content: 'Step', status: 'completed' }] }], ['functions.run_shell_command', { command: 'cat b.txt' }]] }, { say: 'ok' }); await talk(c, 'go');
  assert.equal(p.read('a.txt'), 'one\nthree\n'); assert.equal(p.read('b.txt'), 'new\n'); assert.equal(c.todos[0].text, 'Step'); const back = asked().at(-1).messages.filter((m) => m.role === 'tool').map((m) => m.content); assert.equal(back.length, 6); assert.ok(back.every((t) => !/^Error/.test(t)), back.join('\n---\n')); assert.match(back[2], /a\.txt:2/);
  const takes = new Map([['browser', { do: { enum: ['open', 'click', 'type', 'key', 'look'] }, number: {}, text: {} }], ['read_file', { path: {}, start_line: {} }]]), t = (n, a) => translate(n, a, takes, '/p');
  assert.deepEqual(t('browser_navigate', { url: 'localhost:3000' }), { name: 'browser', a: { do: 'open', text: 'localhost:3000' } }); assert.deepEqual(t('playwright_click', { index: 3 }).a, { do: 'click', number: 3, text: undefined }); assert.deepEqual(t('browser', { do: 'click', number: '2' }).a, { do: 'click', number: 2, text: undefined });
  assert.equal(realName('make_coffee', () => true), 'make_coffee'); assert.equal(realName('Read', (n) => n === 'x'), 'Read');
});
