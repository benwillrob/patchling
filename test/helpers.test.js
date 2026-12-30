// Tiny models that guess ahead for a big one.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

process.env.PATCHLING_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-'));
const { baseOf, chooseHelper, findHelper, forced, guessesOf, helperFor, helpersHere, HELPERS_DIR, measuredHelper, mine, removeHelper } = await import('../src/helpers.js');
const { weightsGB } = await import('../src/memory.js'), { inspectFolder } = await import('../src/models.js'), { withHelper } = await import('../src/bench.js'), S = await import('../src/suggest.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-')), model = path.join(dir, 'Muse-Glimmer-1.5-30B-INT4-Q4_K.gguf'); fs.writeFileSync(model, 'x');
const put = (base, bytes, more = {}) => { const d = path.join(HELPERS_DIR, base); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'h.gguf'), Buffer.alloc(bytes)); fs.writeFileSync(path.join(d, 'helper.json'), JSON.stringify({ base, file: 'h.gguf', bytes: 1000, type: 'draft-dflash2', repo: 'a/b', ...more })); };

test('a model is known by its name without how it was packed', () => {
  for (const [a, b] of [['Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002', 'Qwen4-35B-A3B'], ['Qwen4-35B-A3B-abliterated-UD-IQ3_XXS-00001-of-00002', 'Qwen4-35B-A3B'], ['Muse-Glimmer-1.5-30B-INT4-Q4_K', 'Muse-Glimmer-1.5-30B'], ['Muse-Glimmer-1.5-30B-UD-Q4_K_XL', 'Muse-Glimmer-1.5-30B'], ['gpt-oss-20b-MXFP4', 'gpt-oss-20b'], ['Qwen.Qwen3-Coder-30B-A3B-Instruct.Q3_K_M', 'Qwen3-Coder-30B-A3B-Instruct'], ['Qwen3.8-27B-Q4_K_M', 'Qwen3.8-27B']]) assert.equal(baseOf(`/x/${a}.gguf`), b);
});
test('a helper is used only by its own model, when it is all there and was measured to help', () => {
  assert.equal(mine(model), null); put('Muse-Glimmer-1.5-30B', 10); assert.equal(mine(model), null); put('Muse-Glimmer-1.5-30B', 1000); assert.ok(mine(model)); assert.equal(mine('/x/Muse-Glimmer-30B-Q4_K.gguf'), null); assert.equal(mine('/x/folder'), null);
  assert.equal(helperFor(model), null); measuredHelper(model, { without: 4, with: 3 }); assert.equal(helperFor(model), null); measuredHelper(model, { without: 4, with: 6 }); const h = helperFor(model); assert.deepEqual(h.args.slice(0, 2), ['--spec-type', 'draft-dflash2']); assert.ok(h.args.includes(mine(model).file));
  assert.ok(weightsGB(model) > 900 / 1024 ** 3); chooseHelper(model, false); assert.equal(helperFor(model), null); forced.to = 'on'; assert.ok(helperFor(model)); forced.to = ''; measuredHelper(model, { problem: 'x' }); assert.equal(helperFor(model), null); chooseHelper(model, true); assert.ok(helperFor(model));
  const here = helpersHere([{ id: model, name: 'Glimmer' }, { id: '/x/other.gguf', name: 'Other' }]); assert.deepEqual(here.map((x) => [x.name, x.on, x.problem, x.byItself]), [['Glimmer', true, 'x', false]]); removeHelper(model); assert.equal(helperFor(model), null); assert.throws(() => removeHelper(model), /not installed/);
});
test('measuring compares the same work with and without', async () => {
  const ways = []; const r = await withHelper(async (_, o = {}) => ({ usage: { completion_tokens: o.max ? 100 : 1, prompt_tokens: 20, prompt_tokens_details: { cached_tokens: 19 } }, seconds: o.max ? (forced.to === 'on' ? 10 : 20) : 1 }), (n, of, on) => ways.push(on));
  assert.deepEqual(ways, [false, true, false]); assert.deepEqual(r, { without: 5, with: 10 }); assert.equal(forced.to, '');
});
test('a helper that guesses many words at once is measured that way too, and keeps what was quickest', async () => {
  put('Muse-Glimmer-1.5-30B', 1000); assert.deepEqual(guessesOf(model), [0, 7]); put('Other-7B', 1000, { type: 'draft-eagle3' }); assert.deepEqual(guessesOf('/x/Other-7B-Q4_K.gguf'), [0]);
  const args = [], went = (fast) => async (_, o = {}) => { args.push(helperFor(model)?.args.slice(6).join(' ') ?? 'none'); if (fast === 0 && forced.guesses) throw new Error('no'); return { usage: { completion_tokens: o.max ? 100 : 1, prompt_tokens: 20, prompt_tokens_details: { cached_tokens: 19 } }, seconds: !o.max ? 1 : forced.to === 'off' ? 20 : forced.guesses ? fast : 10 }; };
  const r = await withHelper(went(5), () => {}, [0, 7]); assert.deepEqual(r, { without: 5, with: 20, guesses: 7 }); assert.deepEqual([...new Set(args)], ['none', '', '--spec-draft-n-max 7']);
  measuredHelper(model, r); assert.deepEqual(helperFor(model).args.slice(-2), ['--spec-draft-n-max', '7']);
  for (const slow of [15, 0]) assert.deepEqual(await withHelper(went(slow), () => {}, [0, 7]), { without: 5, with: 10 }); measuredHelper(model, { without: 5, with: 10 }); assert.ok(!helperFor(model).args.includes('--spec-draft-n-max')); removeHelper(model);
});
test('one is found at the publishers, checked, and put in its place', async () => {
  const body = Buffer.concat([Buffer.from('GGUF dflash.selector_rank'), crypto.randomBytes(500)]), sha256 = crypto.createHash('sha256').update(body).digest('hex'), sha = 'a'.repeat(40), other = (rfilename, size = 5) => ({ rfilename, size, lfs: { sha256: 'x' } });
  const hub = http.createServer((q, r) => { if (q.url.includes('/resolve/')) return r.end(body); if (!/\/unsloth\/Qwen4-35B-A3B-GGUF/.test(q.url)) { r.statusCode = 404; return r.end('{}'); } r.end(JSON.stringify({ sha, siblings: [other('Qwen4-35B-A3B-Q4_K.gguf'), other('MTP/mtp-Qwen4-35B-A3B-Q4_K.gguf'), other('MTP/dflash-Qwen4-35B-A3B-Q8_0.gguf'), { rfilename: 'MTP/dflash-Qwen4-35B-A3B-Q4_K_M.gguf', size: body.length, lfs: { sha256 } }] })); });
  await new Promise((ok) => hub.listen(0, '127.0.0.1', ok)); const url = `http://127.0.0.1:${hub.address().port}`, q4 = '/x/Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002.gguf';
  try {
    const h = await findHelper(q4, url); assert.equal(h.file, 'MTP/dflash-Qwen4-35B-A3B-Q4_K_M.gguf'); assert.equal(await findHelper('/x/Nothing-7B-Q4_K.gguf', url), null); await assert.rejects(findHelper('/x/Else-7B-Q4_K.gguf', 'http://127.0.0.1:1'), /Could not reach/);
    if (S.HUB === url || process.env.PATCHLING_HUB) await S.fetchModel(h); else { fs.mkdirSync(path.join(h.dir, 'MTP'), { recursive: true }); fs.writeFileSync(path.join(h.dir, h.file), body); h.after(); }
    assert.equal(mine(q4).type, 'draft-dflash2'); assert.equal(path.dirname(mine(q4).file), h.dir);
  } finally { hub.close(); hub.closeAllConnections(); }
});
test('helpers are not models themselves', () => { for (const f of ['dflash-Muse-Glimmer-1.5-30B-Q4_K_M.gguf', 'mtp-Qwen4-35B-A3B-Q4_K.gguf']) fs.writeFileSync(path.join(dir, f), 'x'); assert.deepEqual(inspectFolder(dir, 'm', 'x').map((x) => x.name), ['Muse-Glimmer-1.5-30B-INT4-Q4_K']); });

test('how well a helper guesses is read from the answer', async () => {
  const { gather } = await import('../src/model.js'), { Readable } = await import('node:stream'), line = (x) => `data: ${JSON.stringify(x)}\n`;
  const r = await gather(Readable.from([line({ choices: [{ delta: { content: 'hi' }, finish_reason: 'stop' }] }), line({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 2 }, timings: { draft_n: 10, draft_n_accepted: 6 } })]), () => {}); assert.equal(r.timings.draft_n_accepted, 6); assert.equal(r.choices[0].message.content, 'hi');
});
