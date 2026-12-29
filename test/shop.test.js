import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

// A stand-in for Hugging Face with two of LM Studio's models.
const small = Buffer.from('small model'), a = Buffer.from('part one '), b = Buffer.from('part two'), sum = (x) => crypto.createHash('sha256').update(x).digest('hex'), asked = [];
const FILES = { 'Nice-8B-Q4_K_M.gguf': small, 'Nice-8B-Q8_0-00001-of-00002.gguf': a, 'Nice-8B-Q8_0-00002-of-00002.gguf': b, 'mmproj-Nice-8B-F16.gguf': small };
const hub = http.createServer((q, r) => {
  asked.push(q.url); const u = new URL(q.url, 'http://x'), send = (x) => r.end(JSON.stringify(x)), gguf = { architecture: 'llama', context_length: 32768, chat_template: '{% if tools %}<tool_call>{% endif %}' };
  if (u.pathname === '/api/models') return send([{ id: 'lmstudio-community/Nice-8B-GGUF', downloads: 10, sha: 'abc', gguf }, { id: 'lmstudio-community/Talker-8B-GGUF', downloads: 99, sha: 'def', gguf: { ...gguf, chat_template: 'plain' } }, { id: 'someone-else/Bad-GGUF', downloads: 999, sha: 'x', gguf }]);
  if (u.pathname === '/api/models/lmstudio-community/Nice-8B-GGUF') return send({ sha: 'abc' });
  if (u.pathname.startsWith('/api/models/lmstudio-community/Nice-8B-GGUF/revision/abc')) return send({ siblings: [...Object.entries(FILES).map(([rfilename, x]) => ({ rfilename, size: x.length, lfs: { sha256: sum(x) } })), { rfilename: 'README.md', size: 3 }, { rfilename: '../../evil.gguf', size: 3 }] });
  const f = FILES[path.basename(u.pathname)]; if (f) return r.end(f); r.writeHead(404).end('{}');
});
await new Promise((r) => hub.listen(0, '127.0.0.1', r)); process.env.PATCHLING_HUB = `http://127.0.0.1:${hub.address().port}`;
const { sizes, weigh, browse, pick } = await import('../src/shop.js'), { fetchModel, download, MODELS_DIR } = await import('../src/suggest.js');
test.after(() => hub.close());
const runner = { llama: true, mlx: true, knows: (f, arch) => arch !== 'new' }, GB = 1024 ** 3, model = (name, arch = 'llama') => ({ id: `lmstudio-community/${name}-GGUF`, gguf: { architecture: arch, context_length: 99999, chat_template: 'tools' } });

test('each size of a model is one choice, and only whole models count', () => {
  const s = sizes([{ rfilename: 'A-Q4_K_M.gguf', size: 5 }, { rfilename: 'A-F16-00001-of-00002.gguf', size: 9 }, { rfilename: 'A-F16-00002-of-00002.gguf', size: 9 }, { rfilename: 'A-Q8_0-00001-of-00002.gguf', size: 9 }, { rfilename: 'mmproj-A.gguf', size: 1 }, { rfilename: '../x.gguf', size: 1 }]);
  assert.deepEqual(s.map((x) => [x.name, x.bytes, x.files.length]), [['A-Q4_K_M', 5, 1], ['A-F16', 18, 2]]);
});
test('the shop says what fits before anything is downloaded', () => {
  const c = (l, gb) => ({ name: `M-${l}`, bytes: gb * GB }), all = [c('Q4_K_M', 5), c('Q6_K', 7), c('Q8_0', 14)], x = weigh(model('M-8B'), all, { limitGB: 10, runner });
  assert.equal(x.best, 'M-Q4_K_M'); assert.deepEqual(x.choices.map((y) => y.fit), ['good', 'good', 'big']); assert.match(x.choices[2].reason, /over your 10 GB limit/); assert.equal(weigh(model('M-8B', 'new'), all, { limitGB: 10, runner }).fit, 'no');
  const quick = weigh(model('M-30B-A3B'), [c('Q4_K_M', 5)], { limitGB: 10, runner }).choices[0].speed; assert.ok(quick > x.choices[0].speed * 3); // reads only a slice of itself
  assert.match(weigh(model('M-8B'), all, { limitGB: 10, runner, disk: 6 * GB }).choices[0].blocked, /more free disk space/); assert.equal(weigh(model('M-8B'), all, { limitGB: 10, runner, have: [{ name: 'M-Q6_K', id: '/here' }] }).choices[1].installed, '/here');
});
test('it lists only LM Studio models, and downloads the checked files of the one that was picked', async () => {
  const s = await browse('nice', 30); assert.match(asked[0], /author=lmstudio-community.*search=nice/); assert.deepEqual(s.models.map((m) => m.name).sort(), ['Nice-8B', 'Talker-8B']); assert.equal(s.models.find((m) => m.name === 'Talker-8B').fit, 'no');
  await assert.rejects(pick('someone-else/Bad-GGUF', 'x'), /not in the shop/); await assert.rejects(pick('lmstudio-community/Nice-8B-GGUF', '../../evil'), /no longer/);
  const m = await pick('lmstudio-community/Nice-8B-GGUF', 'Nice-8B-Q8_0'); assert.equal(m.id, 'lmstudio-community/Nice-8B-GGUF/Nice-8B-Q8_0'); await fetchModel(m); assert.equal(download.problem, '');
  assert.deepEqual(fs.readdirSync(path.join(MODELS_DIR, 'Nice-8B-Q8_0')).sort(), ['Nice-8B-Q8_0-00001-of-00002.gguf', 'Nice-8B-Q8_0-00002-of-00002.gguf']); assert.equal(fs.readFileSync(path.join(MODELS_DIR, 'Nice-8B-Q8_0', 'Nice-8B-Q8_0-00002-of-00002.gguf'), 'utf8'), 'part two');
});
