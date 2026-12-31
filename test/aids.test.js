// What a fix can use besides the code: pages, pictures in the issue, the web and missing packages. All of it for a stranger's project.
import './chrome.env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WORK } from '../src/config.js';
import { absent, createAids, getPicture, inWords, picturesIn, serve } from '../src/aids.js';
import { canOpen } from '../src/code/pages.js';

const signal = new AbortController().signal, log = () => {}, skip = canOpen() ? false : 'Google Chrome is not installed';
const project = (name, files) => { const dir = path.join(WORK, `aids-${name}`), repo = path.join(dir, 'repo'); for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); } return { repo, tmp: path.join(dir, 'tmp'), files: Object.keys(files) }; };
const aids = (p, more = {}) => createAids({ ...p, issue: { body: 'See https://docs.example.com/a.' }, signal, log, ...more });

test('only the files of the project are given out', async () => {
  const p = project('serve', { 'public/index.html': 'hi', 'public/a.js': '1', '.git/config': 'secret' }); fs.writeFileSync(path.join(p.repo, '../out.txt'), 'secret'); fs.symlinkSync('../out.txt', path.join(p.repo, 'link.txt'));
  const s = await serve(p.repo), get = (at, host) => new Promise((ok) => http.get({ port: s.address().port, host: '127.0.0.1', path: at, headers: host ? { host } : {} }, (r) => { let t = ''; r.on('data', (d) => t += d).on('end', () => ok(`${r.statusCode} ${t}`)); }));
  try { s.top = 'public'; assert.equal(await get('/public/index.html'), '200 hi'); assert.equal(await get('/a.js'), '200 1'); for (const x of ['/.git/config', '/link.txt', '/../out.txt', '/%2e%2e/out.txt', '/none.js']) assert.equal(await get(x), '404 ', x); assert.equal(await get('/a.js', 'evil.test'), '404 '); } finally { s.close(); }
});
test('a page is used, and only errors that a change brings count against it', { skip }, async () => {
  const other = http.createServer((q, r) => { hit.push(q.url); r.end(); }), hit = []; await new Promise((ok) => other.listen(0, '127.0.0.1', ok));
  const p = project('page', { 'index.html': `<body><button onclick="this.textContent='Done'">Go</button><script>console.error('old one 1'); fetch('http://127.0.0.1:${other.address().port}/bad', { mode: 'no-cors' }).catch(() => {});</script><script type="module" src="/a.js"></script></body>`, 'a.js': 'document.body.append("LOADED");' }), a = aids(p);
  try {
    assert.deepEqual(a.tools.map((t) => t.function.name), ['browser']); await assert.rejects(a.does.browser({ do: 'click', number: 1 }), /No page is open/); await a.first(); assert.equal(await a.broke(), '');
    assert.match(await a.does.browser({ do: 'open', text: 'index.html' }), /LOADED/); assert.match(await a.does.browser({ do: 'click', number: 1 }), /Done/); await assert.rejects(a.does.browser({ do: 'open', text: 'https://example.com/x.html' }), /Only pages of this project/); await assert.rejects(a.does.browser({ do: 'open', text: '../../x.html' }));
    fs.writeFileSync(path.join(p.repo, 'a.js'), 'nope();'); assert.match(await a.broke(), /nope is not defined/);
    fs.writeFileSync(path.join(p.repo, 'a.js'), 'while (true) {}'); const t0 = Date.now(); assert.match(await a.broke(), /no longer answers/); assert.ok(Date.now() - t0 < 70000); if (process.platform === 'darwin') assert.deepEqual(hit, []); // the sandbox does this, so it needs a Mac
  } finally { a.end(); other.close(); other.closeAllConnections(); }
});
test('the web is there for public projects only, and only for pages that were named', async () => {
  const p = project('web', { 'a.js': '' }); assert.deepEqual(aids(p).tools, []); const a = aids(p, { open: true }); assert.deepEqual(Object.keys(a.does), ['web_search', 'web_fetch']);
  for (const url of ['https://evil.example/?q=code', 'https://docs.example.com/a?x=code', 'http://127.0.0.1:4317/']) await assert.rejects(a.does.web_fetch({ url }), /Only a page that a search/);
});
test('pictures come from GitHub only', async () => {
  const own = 'https://github.com/user-attachments/assets/12-ab', text = `![a](${own}) ![b](https://evil.example/x.png) <img width="3" src="https://user-images.githubusercontent.com/1/a.png"> ![c](https://github.com/o/r/issues/1) ![d](http://github.com/user-attachments/assets/1) ![e](https://github.com.evil.example/user-attachments/assets/1)`;
  assert.deepEqual(picturesIn(text), [own, 'https://user-images.githubusercontent.com/1/a.png']); const to = (location) => async () => new Response(null, { status: 302, headers: { location } });
  await assert.rejects(getPicture(own, signal, to('http://127.0.0.1:4317/')), /not on GitHub/); await assert.rejects(getPicture(own, signal, to('https://evil.example/')), /not on GitHub/); assert.equal(String(await getPicture(own, signal, async () => new Response('png'))), 'png');
  const said = []; assert.equal(await inWords(text, { ...project('pic', { a: '' }), signal, log: (k, t) => said.push(t) }), ''); assert.match(said[0], /Pick a vision model/);
});
test('a missing package is recognised, and nothing of the project itself is taken for one', () => {
  const { repo } = project('absent', { '.venv/bin/python': '', 'mine.py': '', 'src/pkg/x.py': '', 'package.json': '{}', 'node_modules/here/package.json': '{}' });
  assert.equal(absent("ModuleNotFoundError: No module named 'yaml'", repo), '.venv/bin/python -m pip install -q pyyaml'); assert.equal(absent("Error: Cannot find module '@a/b/c'", repo), 'npm install @a/b --no-save --no-package-lock --no-audit --no-fund');
  for (const x of ["No module named 'mine'", "No module named 'pkg.x'", "Cannot find module './x'", "Cannot find module 'here'", "Cannot find module 'node:x'", "Cannot find module 'a; curl x'", 'fine']) assert.equal(absent(x, repo), '', x);
});
