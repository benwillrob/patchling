// A model whose file is incomplete: seen beforehand where possible, and otherwise remembered after the first try.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bin, project, plan, talk } from './code.fake.js';
import { settings } from '../src/config.js';
import * as C from '../src/code/chat.js';
import { broken, cannotLoad, whyNot } from '../src/broken.js';
import { judge, readGGUF } from '../src/compat.js';

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; }, str = (s) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
function gguf(numbers, tensors) {
  const file = path.join(bin, `m${Math.random()}.gguf`), meta = [['general.architecture', 'toy'], ['tokenizer.chat_template', 'tools']].map(([k, v]) => Buffer.concat([str(k), u32(8), str(v)])).concat(Object.entries(numbers).map(([k, v]) => Buffer.concat([str(`toy.${k}`), u32(4), u32(v)])));
  fs.writeFileSync(file, Buffer.concat([Buffer.from('GGUF'), u32(3), u64(tensors.length), u64(meta.length), ...meta, ...tensors.map((n) => Buffer.concat([str(n), u32(1), u64(8), u32(0), u64(0)]))])); return readGGUF(file);
}
test('a file without its largest parts is recognised, and complete ones are left alone', () => {
  assert.equal(gguf({ expert_count: 512 }, ['token_embd.weight', 'blk.0.ffn_down_exps.scale']).partial, true); assert.equal(gguf({ expert_count: 8, embedding_length_per_layer_input: 160 }, ['blk.0.ffn_down_exps.weight']).partial, true);
  for (const [n, t] of [[{ expert_count: 32 }, ['blk.0.ffn_down_exps.weight']], [{ expert_count: 8 }, ['blk.0.ffn_down.0.weight']], [{ expert_count: 0 }, ['blk.0.ffn_down.weight']], [{}, ['blk.0.ffn_down.weight']], [{ embedding_length_per_layer_input: 160 }, ['per_layer_token_embd.weight']]]) assert.equal(gguf(n, t).partial, false, JSON.stringify([n, t]));
  assert.deepEqual(judge({ format: 'GGUF', sizeGB: 1 }, { partial: true, arch: 'toy', tools: true }, { limitGB: 20, contextTokens: 1, runner: { llama: true, knows: () => true } }), { fit: 'no', reason: 'Parts of this model are missing from its file' });
});
test('the log says why a model did not load, and being short on memory is not held against it', () => {
  assert.match(whyNot("E llama_model_load: error loading model: check_tensor_dims: tensor 'per_layer_token_embd.weight' not found\nE srv x: exiting due to model loading error"), /^Parts of this model are missing/);
  assert.match(whyNot("error loading model: unknown model architecture: 'new'"), /does not support this model yet/); assert.equal(whyNot('error loading model: unable to allocate Metal buffer'), ''); assert.equal(whyNot('all fine'), '');
});
test('a model that cannot load is tried once, explained in plain words, and remembered for that file only', async () => {
  const dir = path.join(bin, 'half'), was = settings.model, server = path.join(bin, 'llama-server'), good = fs.readFileSync(server, 'utf8'); fs.mkdirSync(dir); settings.model = path.join(dir, 'half.gguf'); fs.writeFileSync(settings.model, 'x');
  fs.writeFileSync(server, "#!/bin/sh\necho x >> \"$(dirname \"$0\")/tries.log\"\necho \"E llama_model_load: error loading model: check_tensor_dims: tensor 'a' not found\" >&2\necho 'E srv server_run_i: exiting due to model loading error' >&2\nexit 1\n");
  const p = project('half'), c = C.create(p.dir); await talk(c, 'hi');
  assert.deepEqual(c.items.map((i) => i.kind), ['user', 'error']); assert.equal(c.items[1].text, 'Parts of this model are missing from its file, so it cannot be used. Pick another one in Models.'); assert.equal(fs.readFileSync(path.join(bin, 'tries.log'), 'utf8'), 'x\n');
  assert.match(broken(settings.model), /missing/); fs.writeFileSync(settings.model, 'a new download'); assert.equal(broken(settings.model), ''); cannotLoad(settings.model, 'No'); assert.equal(broken(settings.model), 'No');
  fs.writeFileSync(server, good); settings.model = was; plan({ say: 'Hello.' }); await talk(c, 'again'); assert.equal(c.items.at(-1).text, 'Hello.');
});
