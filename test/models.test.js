import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from '../src/config.js';
import { inspectFolder } from '../src/models.js';
import { judge, pick, writeSpeed, readGGUF } from '../src/compat.js';

test('spots incomplete downloads and skips image helper files', () => {
  const d = path.join(WORK, 'folder'); fs.mkdirSync(d, { recursive: true });
  const put = (f, s = 'x') => fs.writeFileSync(path.join(d, f), s);
  put('config.json', '{"quantization":{}}'); put('model.safetensors.index.json', '{"weight_map":{"a":"1.safetensors","b":"2.safetensors"}}'); put('1.safetensors');
  assert.equal(inspectFolder(d, 'm', 's')[0].problem, 'Download is incomplete');
  put('2.safetensors'); assert.equal(inspectFolder(d, 'm', 's')[0].problem, null);
  put('q.gguf'); put('q-mmproj.gguf'); assert.deepEqual(inspectFolder(d, 'm', 's').map((x) => x.name), ['q']);
  assert.throws(() => readGGUF(path.join(d, 'q.gguf')));
  fs.rmSync(d, { recursive: true });
});
test('speed estimates match speeds measured on an M3', () => {
  for (const [bytes, experts, used, real] of [[5.04e9, 0, 0, 12.4], [13.79e9, 32, 4, 22.3], [18.56e9, 128, 8, 26.4]])
    assert.ok(Math.abs(writeSpeed(bytes, experts, used, 100) / real - 1) < 0.15, `${bytes}: ${writeSpeed(bytes, experts, used, 100)}`);
});
test('verdicts', () => {
  const runner = { llama: true, mlx: true, knows: (_, a) => a !== 'new' }, o = { limitGB: 8, contextTokens: 12000, runner };
  const m = { format: 'MLX', sizeGB: 4.7, needsGB: 6.9 }, f = { arch: 'x', tools: true, context: 32768 };
  assert.equal(judge(m, f, o).fit, 'good');
  assert.equal(judge({ ...m, needsGB: 9 }, f, o).fit, 'big');
  for (const bad of [{ tools: false }, { arch: 'new' }, { context: 4096 }, { images: true }]) assert.equal(judge(m, { ...f, ...bad }, o).fit, 'no');
  assert.equal(pick([{ fit: 'good', sizeGB: 3 }, { fit: 'good', sizeGB: 5 }, { fit: 'big', sizeGB: 9 }]).sizeGB, 5);
});
