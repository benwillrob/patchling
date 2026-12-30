import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.PATCHLING_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-'));
const { HELPERS, helperFor, helpersFor, removeHelper } = await import('../src/helpers.js');
const { weightsGB } = await import('../src/memory.js');
const { inspectFolder } = await import('../src/models.js');
const h = HELPERS[0], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-')), model = path.join(dir, 'gpt-oss-20b-MXFP4.gguf'); fs.writeFileSync(model, 'x');
const put = (bytes) => { fs.mkdirSync(h.dir, { recursive: true }); fs.writeFileSync(path.join(h.dir, h.file), ''); fs.truncateSync(path.join(h.dir, h.file), bytes); };

test('a helper is used only by its own model, and only when it is all there', () => {
  assert.equal(helperFor(model), null);
  put(10); assert.equal(helperFor(model), null);
  put(h.bytes); assert.ok(helperFor(model).args.includes(path.join(h.dir, h.file)));
  assert.equal(helperFor('/x/Ornith-9B.gguf'), null);
  assert.ok(weightsGB(model) > h.bytes / 1024 ** 3); // its memory counts towards the limit
  removeHelper(h.id); assert.equal(helperFor(model), null); assert.throws(() => removeHelper('../x'), /Unknown/);
});
test('helpers are offered only for models that run here, and are not models themselves', () => {
  const m = { id: model, format: 'GGUF', fit: 'good' };
  assert.deepEqual(helpersFor([m]).map((x) => [x.id, x.installed, x.blocked]), [[h.id, false, '']]);
  assert.equal(helpersFor([{ ...m, fit: 'no' }]).length, 0); assert.match(helpersFor([m], 1e9)[0].blocked, /free disk/);
  fs.writeFileSync(path.join(dir, 'dflash-Muse-Glimmer-1.5-30B-Q4_K_M.gguf'), 'x');
  assert.deepEqual(inspectFolder(dir, 'm', 'x').map((x) => x.name), ['gpt-oss-20b-MXFP4']);
});
