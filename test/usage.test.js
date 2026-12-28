import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGPU, parseCPU, compare, placement } from '../src/usage.js';
const text = (a, b) => `  "AppUsage" = ({"API"="Metal","accumulatedGPUTime"=${a}},{"accumulatedGPUTime"=5})\n  "IOUserClientCreator" = "pid 10, llama-server"\n  "AppUsage" = ({"accumulatedGPUTime"=${b}})\n  "IOUserClientCreator" = "pid 20, Other"\n  "AppUsage" = ()\n  "IOUserClientCreator" = "pid 30, Idle"\n`;
test('splits GPU and CPU time between the model and other apps', () => {
  assert.equal(parseGPU(text(100, 7)).get(10), 105); assert.equal(parseGPU(text(1, 7)).get(30), 0);
  const a = { at: 0, gpu: parseGPU(text(0, 0)), cpu: 10 }, b = { at: 10000, gpu: parseGPU(text(7e9, 2e9)), cpu: 14 };
  assert.deepEqual(compare(a, b, 10, 8), { gpu: 70, otherGPU: 20, cpu: 5 });
  // An app that just appeared must not count its whole past, and a vanished model gives no figures.
  b.gpu.set(40, 9e12); assert.equal(compare(a, b, 10, 8).otherGPU, 20); assert.equal(compare(a, b, 99, 8).gpu, null);
});
test('reads processor time', () => { assert.equal(parseCPU('  1:02.50'), 62.5); assert.equal(parseCPU('01:00:01'), 3601); assert.ok(Number.isNaN(parseCPU(''))); });
test('reads where a model is loaded, like ollama ps', () => {
  const at = (rows) => rows.map(([w, k, n]) => `0.00.4 I load_tensors: ${w.padStart(12)} ${k} buffer size =  ${n} MiB`).join('\n');
  assert.equal(placement(at([['CPU', 'model', 12.58], ['MTL0', 'model', 66.91]]) + '\nI load_tensors: offloaded 13/13 layers to GPU'), 100);
  assert.equal(placement(at([['CPU', 'model', 48], ['MTL0', 'model', 52]])), 52);
  assert.equal(placement(at([['CPU', 'model', 12.73], ['CPU_REPACK', 'model', 66.76]]) + '\nI load_tensors: offloaded 0/13 layers to GPU'), 0);
  assert.equal(placement('nothing here'), null);
});
