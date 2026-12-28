import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';

const model = Buffer.from('w'.repeat(50000)), sha = crypto.createHash('sha256').update(model).digest('hex'); let ranges = [], bad = false, keys = [];
const cdn = http.createServer((q, r) => { keys.push('cdn ' + (q.headers.authorization || 'none')); const from = +(q.headers.range?.match(/\d+/)?.[0] || 0); if (from) { ranges.push(from); r.statusCode = 206; } r.end(model.subarray(from)); });
await new Promise((ok) => cdn.listen(0, '127.0.0.1', ok)); cdn.unref();
const hub = http.createServer((q, r) => {
  keys.push('hub ' + (q.headers.authorization || 'none'));
  if (q.url === '/api/whoami-v2') { r.statusCode = q.headers.authorization === 'Bearer hf_goodgoodgood' ? 200 : 401; return r.end('{"name":"sam"}'); }
  if (q.url.startsWith('/api/')) return r.end(JSON.stringify({ siblings: [{ rfilename: 'config.json', size: 2 }, { rfilename: 'model.safetensors', size: model.length, lfs: { sha256: bad ? 'nope' : sha } }, { rfilename: '../evil.json', size: 1 }, { rfilename: 'run.py', size: 1 }] }));
  if (q.url.endsWith('config.json')) return r.end('{}');
  r.writeHead(302, { location: `http://127.0.0.1:${cdn.address().port}/file` }); r.end();
});
await new Promise((ok) => hub.listen(0, '127.0.0.1', ok)); hub.unref();
process.env.PATCHLING_HUB = `http://127.0.0.1:${hub.address().port}`;
const { CATALOG, quicker, startDownload, checkToken, download, MODELS_DIR } = await import('../src/suggest.js');
const { judge, readable } = await import('../src/compat.js');

test('suggests only quicker models that fit and are not here yet', () => {
  const runner = { llama: true, mlx: true, knows: () => true }, judged = CATALOG.map((m) => ({ ...m, ...judge(m, { tools: true, ...m }, { limitGB: 8, contextTokens: 0, runner }) }));
  const ask = (maxGB, installed = [], disk = 1e12) => quicker(judged, installed, { maxGB, reference: { speed: 12 }, disk });
  assert.deepEqual(ask(8).map((m) => m.id), ['lfm2.5-8b']); assert.ok(ask(16).some((m) => m.id === 'gpt-oss-20b')); assert.ok(!ask(16).some((m) => m.id === 'qwen3-coder-30b'));
  assert.ok(ask(24).some((m) => m.id === 'qwen3-coder-30b')); assert.equal(ask(4).length, 0);
  assert.ok(!ask(16, [{ name: 'gpt-oss-20b', fit: 'good' }]).some((m) => m.id === 'gpt-oss-20b')); assert.ok(ask(16, [{ name: 'gpt-oss-20b', fit: 'no' }]).some((m) => m.id === 'gpt-oss-20b'));
  assert.match(ask(8, [], 6e9)[0].blocked, /free disk space/); assert.equal(ask(8)[0].blocked, '');
});
test('rules out models whose tool calls the runner cannot read', () => {
  assert.ok(readable('<tool_call>\n<function=')); assert.ok(readable('<|tool_call_start|>')); assert.ok(!readable('<|channel|>commentary to=functions tools'));
});
test('a download resumes, is checked, and takes only model files', { skip: fs.statfsSync('/').bavail * fs.statfsSync('/').bsize < 11e9 && 'too little disk space' }, async () => {
  const part = path.join(MODELS_DIR, '.lfm2.5-8b.part'), dir = path.join(MODELS_DIR, 'LFM2.5-8B-A1B-MLX-4bit'); fs.mkdirSync(part, { recursive: true });
  fs.writeFileSync(path.join(part, 'model.safetensors'), model.subarray(0, 20000));
  keys = []; await startDownload('lfm2.5-8b', 'hf_goodgoodgood');
  assert.ok(keys.includes('hub Bearer hf_goodgoodgood')); assert.deepEqual(keys.filter((k) => k.startsWith('cdn')), ['cdn none']); // the token stays with Hugging Face
  assert.equal(download.problem, ''); assert.deepEqual(ranges, [20000]);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['config.json', 'model.safetensors']); assert.ok(fs.readFileSync(path.join(dir, 'model.safetensors')).equals(model));
  fs.rmSync(dir, { recursive: true }); bad = true; await startDownload('lfm2.5-8b');
  assert.match(download.problem, /damaged/); assert.ok(!fs.existsSync(dir)); assert.throws(() => startDownload('nope'), /Unknown/);
  fs.rmSync(MODELS_DIR, { recursive: true });
});
test('checks a token before keeping it', async () => {
  assert.equal((await checkToken('hf_goodgoodgood')).name, 'sam');
  await assert.rejects(checkToken('hf_wrongwrongwrong'), /did not accept/); await assert.rejects(checkToken('ghp_something12345'), /does not look like/);
});
