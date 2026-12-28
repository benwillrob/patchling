import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from '../src/config.js';
import { inspectFolder } from '../src/models.js';
import { judge, recommend, correction, writeSpeed, readGGUF } from '../src/compat.js';
import { addStep, speeds } from '../src/measured.js';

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
  const m = { format: 'MLX', sizeGB: 4.7 }, f = { arch: 'x', tools: true, context: 32768 };
  assert.equal(judge(m, f, o).fit, 'good');
  assert.equal(judge({ ...m, sizeGB: 9 }, f, o).fit, 'big');
  for (const bad of [{ tools: false }, { arch: 'new' }, { context: 4096 }, { images: true }]) assert.equal(judge(m, { ...f, ...bad }, o).fit, 'no');
  // A real measurement replaces the estimate, and a slower Mac scales the rest.
  assert.equal(judge(m, f, { ...o, real: { write: 5, read: 50 } }).speed, 5); assert.equal(judge(m, f, { ...o, real: { write: 5, read: 50 } }).measured, true);
  assert.ok(Math.abs(judge(m, f, { ...o, factor: 0.5 }).speed * 2 - judge(m, f, o).speed) < 0.01);
});
test('recommendations change with the Mac', () => {
  const runner = { llama: true, mlx: true, knows: () => true }, f = { arch: 'x', tools: true, context: 32768 };
  const mac = (totalGB, bw, sizes, freeGB = 99) => recommend(sizes.map((sizeGB) => ({ id: 'm' + sizeGB, name: 'm' + sizeGB, sizeGB, ...judge({ format: 'MLX', sizeGB }, f, { limitGB: 8, contextTokens: 12000, runner, factor: bw / 100 }) })), { politeGB: totalGB * 0.4, maxGB: Math.max(8, Math.floor(totalGB * 2 / 3)), freeGB, totalGB });
  const all = [2.5, 4.7, 7.6, 16, 35];
  assert.equal(mac(24, 100, all).id, 'm4.7'); assert.equal(mac(24, 100, all).memoryGB, 8); assert.equal(mac(24, 100, all).up.id, 'm7.6');
  assert.equal(mac(64, 400, all).id, 'm16'); assert.ok(mac(16, 100, all).memoryGB <= 6.5); assert.equal(mac(16, 100, all).id, 'm2.5');
  assert.match(mac(24, 100, all, 6).now, /short on memory/); assert.equal(mac(24, 100, all, 30).now, '');
  assert.match(mac(16, 100, [4.7]).reason, /lightest/); assert.equal(mac(8, 100, [16]), null);
  for (const gb of [8, 16, 24, 32, 64, 128]) { const r = mac(gb, 100, all); if (r) assert.ok(r.memoryGB <= Math.max(8, gb * 2 / 3)); }
});
test('learns speed from ordinary steps', () => {
  let s; assert.equal(speeds(s), null);
  for (let i = 0; i < 20; i++) { const read = 200 + (i * 977) % 4000, written = 40 + (i * 131) % 500; s = addStep(s, { read, written, seconds: read / 100 + written / 12, spareGB: 1.2 }); }
  assert.ok(Math.abs(speeds(s).write - 12) < 0.2); assert.ok(Math.abs(speeds(s).read - 100) < 2); assert.ok(Math.abs(s.overheadGB - 1.2) < 0.01);
  for (let i = 0; i < 80; i++) { const read = 200 + (i * 977) % 4000, written = 40 + (i * 131) % 500; s = addStep(s, { read, written, seconds: read / 50 + written / 6, spareGB: 1 }); }
  assert.ok(speeds(s).write < 7); assert.ok(s.overheadGB < 1.05);
  assert.equal(correction([]), 1); assert.equal(correction([[6, 12]]), 0.5);
});
