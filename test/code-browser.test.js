// It can use the project's web pages like a person, and understands tools by the names other apps give them.
import { CHROME } from './chrome.env.js';
import './code.env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { asked, plan, project, talk, temp, told } from './code.fake.js';
import { find } from '../src/code/web.js';
import { decide } from '../src/code/rules.js';
import { realName, translate } from '../src/code/names.js';
const P = await import('../src/code/policy.js'), { names, openWay } = await import('../src/code/way.js'), C = await import('../src/code/chat.js'), { closeBrowsers, isOpen } = await import('../src/code/browser.js'), skip = !fs.existsSync(CHROME) && 'needs Google Chrome';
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
  const p = project('walls', { 'a.html': `<body>mine<script src="${secret}"></script><script>fetch('https://example.com').then(() => document.body.append('ONLINE'), () => document.body.append('offline'))</script></body>` }), c = C.create(p.dir, 'ask');
  const [page, web, away, gone] = await steps(c, { do: 'open', text: 'a.html' }, { do: 'open', text: 'https://192.168.1.1/' }, { do: 'open', text: '../other.html' }, { do: 'open', text: 'localhost:1' });
  assert.match(page, /mine/); assert.doesNotMatch(page, /LEAKED|ONLINE/); assert.match(web, /your own network/); assert.match(away, /^Error/); assert.match(gone, /did not open/); C.remove(c.id); assert.ok(!isOpen(c.id));
  assert.equal(decide('plan', 'browser', { do: 'click' }), 'planning'); assert.equal(decide('plan', 'browser', { do: 'open' }), 'yes'); assert.equal(decide('ask', 'browser', { do: 'click' }), 'yes');
});
// Sites of its own stand in for the internet: every name leads to this Mac.
const site = http.createServer((q, r) => { hits.push([q.headers.host, q.url, q.headers['proxy-authorization']]); r.setHeader('content-type', q.url.endsWith('.js') ? 'text/javascript' : 'text/html'); r.setHeader('access-control-allow-origin', '*'); r.end(q.url.endsWith('.js') ? 'document.body.append(" LIB")' : q.url === '/two' ? '<h1>Second</h1>' : `<title>Site</title><h1>Hello</h1><a href="/two">Next</a><a href="http://bad.test:${site.address().port}/x">Bad</a>`); }), hits = [];
await new Promise((ok) => site.listen(0, '127.0.0.1', ok)); test.after(() => { site.close(); site.closeAllConnections(); }); const real = names.resolve, at = (host, rest = '/') => `http://${host}:${site.address().port}${rest}`, online = () => { names.resolve = async (h) => (h.endsWith('.test') ? '127.0.0.1' : real(h)); hits.length = 0; };
test('working alone it opens websites, follows links, and loads what a page of the project needs', { skip }, async () => {
  online(); const [, c] = auto('web', { 'a.html': `<body>mine<script src="${at('cdn.test', '/lib.js')}"></script></body>` });
  const [web, two, own] = await steps(c, { do: 'open', text: at('shop.test') }, { do: 'click', text: 'Next' }, { do: 'open', text: 'a.html' }); assert.match(web, /only information[^]*Hello[^]*1 link “Next”/); assert.match(two, /Second/); assert.match(own, /mine LIB/); assert.doesNotMatch(own, /only information/);
  assert.ok(hits.length >= 3 && hits.every((h) => h[2] === undefined)); // the password of the way out stays here
  P.block(true); try { assert.ok(!isOpen(c.id)); const [no, still] = await steps(c, { do: 'open', text: at('shop.test') }, { do: 'open', text: 'a.html' }); assert.match(no, /blocked/); assert.match(still, /mine/); assert.doesNotMatch(still, /LIB/); assert.match(asked()[0].messages[0].content, /They have no internet\./); assert.doesNotMatch(JSON.stringify(asked()[0].tools), /real websites/); } finally { P.block(false); }
});
test('in the other modes a website is asked about first, and forbidden sites stay shut', { skip }, async () => {
  online(); const p = project('asks', { 'a.html': `<body>mine<script src="${at('cdn.test', '/lib.js')}"></script></body>`, '.claude/settings.json': '{"permissions":{"deny":["WebFetch(domain:bad.test)"]}}' }), c = C.create(p.dir, 'edits'), go = async (o, say = 'yes') => { plan(does(o), { say: 'ok' }); const q = await talk(c, 'next', () => say); return [q.filter((x) => x.kind === 'internet').length, told()]; };
  assert.deepEqual((await go({ do: 'open', text: at('shop.test') }, 'no'))[0], 1); assert.equal(hits.length, 0);
  const [asks, page] = await go({ do: 'open', text: at('shop.test') }); assert.equal(asks, 1); assert.match(page, /Hello/); assert.equal((await go({ do: 'click', text: 'Next' }))[0], 0); await go({ do: 'open', text: at('shop.test') }); await go({ do: 'click', text: 'Bad' }); assert.ok(!hits.some((h) => h[0].startsWith('bad.test')));
  assert.match((await go({ do: 'open', text: at('bad.test') }))[1], /^Error/); hits.length = 0; const own = await go({ do: 'open', text: 'a.html' }); assert.equal(own[0], 0); assert.match(own[1], /mine/); assert.equal(hits.length, 0);
});
test('a website cannot reach servers on this Mac, and a page of the project can', { skip }, async () => {
  online(); const got = [], mine = http.createServer((q, r) => { got.push(q.url); r.setHeader('access-control-allow-origin', '*'); r.setHeader('content-type', 'text/html'); r.end(`<h1>Local</h1><a href="${at('evil.test')}">Out</a><script>fetch('/own').then(() => document.body.append('FINE'))</script>`); }); await new Promise((ok) => mine.listen(0, '127.0.0.1', ok)); const port = mine.address().port;
  const evil = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<h1>Evil</h1><img src="http://localhost:${port}/bad1"><script>for (const h of ['127.0.0.1', 'localhost']) fetch('http://' + h + ':${port}/bad2', { mode: 'no-cors' }).catch(() => {}); new WebSocket('ws://127.0.0.1:${port}/bad3');</script><a href="http://localhost:${port}/bad4">In</a>`); }); await new Promise((ok) => evil.listen(0, '127.0.0.1', ok)); const away = `http://evil.test:${evil.address().port}/`;
  try {
    const [, c] = auto('gap', { 'a.html': `<body>mine<a href="${away}">Go</a></body>` }), [local, page, inside, back, over] = await steps(c, { do: 'open', text: `localhost:${port}` }, { do: 'open', text: away }, { do: 'click', text: 'In' }, { do: 'open', text: 'a.html' }, { do: 'click', text: 'Go' });
    assert.match(local, /Local[^]*FINE/); assert.match(page, /Evil/); assert.doesNotMatch(inside, /Local/); assert.match(back, /mine/); assert.match(over, /Evil/); assert.deepEqual(got.filter((x) => /bad/.test(x)), []);
  } finally { for (const s of [mine, evil]) { s.close(); s.closeAllConnections(); } }
});
test('a website in a frame of a project page cannot reach servers on this Mac', { skip }, async () => {
  online(); const got = []; let away = ''; const mine = http.createServer((q, r) => { got.push(q.url); r.setHeader('access-control-allow-origin', '*'); r.setHeader('content-type', 'text/html'); if (q.url === '/hop') return r.writeHead(302, { location: away }).end(); r.end(`<h1>Local</h1><iframe src="${away}?deep"></iframe>`); }); await new Promise((ok) => mine.listen(0, '127.0.0.1', ok)); const port = mine.address().port, seen = [];
  const evil = http.createServer((q, r) => { seen.push(q.url); r.setHeader('content-type', 'text/html'); r.end(`<h1>Evil</h1><img src="http://127.0.0.1:${port}/bad1"><script>fetch('http://localhost:${port}/bad2', { mode: 'no-cors' }).catch(() => {});</script>`); }); await new Promise((ok) => evil.listen(0, '127.0.0.1', ok)); away = `http://evil.test:${evil.address().port}/`;
  try {
    const [, c] = auto('frames', { 'a.html': `<body>mine<iframe src="${away}?plain"></iframe><object data="${away}?object" type="text/html"></object><embed src="${away}?embed" type="text/html"><iframe src="http://localhost:${port}/hop"></iframe><iframe src="http://localhost:${port}/in"></iframe><iframe srcdoc='<iframe src="${away}?doc"></iframe>'></iframe><script>fetch('http://localhost:${port}/ok').then(() => document.body.append('FINE'))</script></body>` });
    const [page] = await steps(c, { do: 'open', text: 'a.html' }, { do: 'wait', text: '1' });
    assert.match(page, /mine[^]*FINE/); assert.match(page, /was not shown in its frame/); assert.ok(got.includes('/ok') && got.includes('/in') && got.includes('/hop')); assert.deepEqual(got.filter((x) => /bad/.test(x)), []); assert.deepEqual(seen, []);
  } finally { for (const s of [mine, evil]) { s.close(); s.closeAllConnections(); } }
});
test('no other program gets out the way of the browser, and it never leads to this Mac', async () => {
  names.resolve = real; hits.length = 0; const w = await openWay(), use = (target, auth, method = 'GET') => new Promise((ok) => http.request({ host: '127.0.0.1', port: w.port, method, path: target, headers: auth ? { 'proxy-authorization': `Basic ${Buffer.from(auth).toString('base64')}` } : {} }).on('response', (r) => { r.resume(); ok(r.statusCode); }).on('connect', (r, s) => { s.destroy(); ok(r.statusCode); }).on('error', () => ok(0)).end()), local = `127.0.0.1:${site.address().port}`, key = `${w.user}:${w.pass}`;
  assert.equal(await use(`http://${local}/`), 407); assert.equal(await use(local, '', 'CONNECT'), 407); assert.equal(await use(local, 'patchling:wrong', 'CONNECT'), 407);
  for (const h of [local, '192.168.1.1:80', '[::1]:80', '169.254.1.1:80']) { assert.equal(await use(`http://${h}/`, key), 403, h); assert.equal(await use(h, key, 'CONNECT'), 403, h); }
  online(); assert.equal(await use(at('shop.test'), key), 200); assert.equal(await use(`shop.test:${site.address().port}`, key, 'CONNECT'), 200); P.block(true); try { assert.equal(await use(at('shop.test'), key), 403); } finally { P.block(false); w.close(); names.resolve = real; }
  assert.equal(await use(at('shop.test'), key), 0);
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
