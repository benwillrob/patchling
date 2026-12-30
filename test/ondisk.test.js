// Models with a table that stays on the disk: it is recognised, and not counted as memory.
import './code.env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { diskArgs, isTable, partsOf, tableOf } from '../src/ondisk.js';
import { inspectFolder } from '../src/models.js';
import { weightsGB } from '../src/memory.js';
import { readGGUF } from '../src/compat.js';

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; }, str = (s) => Buffer.concat([u64(s.length), Buffer.from(s)]);
const meta = [[str('general.architecture'), u32(8), str('toy')], [str('toy.embedding_length_per_layer_input'), u32(4), u32(128)]].map((x) => Buffer.concat(x));
const gguf = (tensors, size) => Buffer.concat([Buffer.from('GGUF'), u32(3), u64(tensors.length), u64(meta.length), ...meta, ...tensors.map((n) => Buffer.concat([str(n), u32(1), u64(8), u32(0), u64(0)])), Buffer.alloc(size)]);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ondisk-')), put = (name, tensors, size) => { const f = path.join(dir, name); fs.writeFileSync(f, gguf(tensors, size)); return f; }; test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('the table is found, stays on the disk and does not count', () => {
  const one = put('Big-00001-of-00002.gguf', ['token_embd.weight', 'output.weight'], 3000), two = put('Big-00002-of-00002.gguf', ['per_layer_token_embd.weight'], 900000), bytes = fs.statSync(one).size;
  assert.equal(tableOf(one), two); assert.ok(!isTable(one)); assert.deepEqual(diskArgs(one), ['-lm', 'mmap', '-lzm', 'on', '-ot', 'per_layer_token_embd=CPU']); assert.equal(readGGUF(one).partial, false);
  assert.equal(Math.round(weightsGB(one) * 1024 ** 3), bytes); const [m] = inspectFolder(dir, 'x', 'y'); assert.equal(m.name, 'Big'); assert.equal(Math.round(m.sizeGB * 1024 ** 3), bytes); assert.equal(m.problem, null);
  fs.rmSync(two); assert.equal(diskArgs(one), null); assert.equal(readGGUF(one).partial, true); assert.equal(inspectFolder(dir, 'x', 'y')[0].problem, 'Download is incomplete'); fs.rmSync(one);
});
test('a model that can guess its next words does so', () => {
  const extra = Buffer.concat([str('toy.nextn_predict_layers'), u32(4), u32(1)]); meta.push(extra); const f = put('Fast-00001-of-00002.gguf', ['token_embd.weight'], 100); meta.pop(); put('Fast-00002-of-00002.gguf', ['per_layer_token_embd.weight'], 100);
  assert.deepEqual(diskArgs(f).slice(-4), ['--spec-type', 'draft-mtp', '--spec-draft-n-max', '2']);
});
test('ordinary models in parts count in full and load as before', () => {
  const a = put('Two-00001-of-00002.gguf', ['token_embd.weight', 'per_layer_token_embd.weight'], 1000), b = put('Two-00002-of-00002.gguf', ['output.weight'], 5000); assert.equal(diskArgs(a), null); assert.deepEqual(partsOf(a), [a, b]);
  assert.equal(Math.round(weightsGB(a) * 1024 ** 3), fs.statSync(a).size + fs.statSync(b).size); const c = put('One.gguf', ['per_layer_token_embd.weight'], 10); assert.equal(diskArgs(c), null); assert.deepEqual(partsOf(c), [c]);
});
