import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from '../src/config.js';
import { locate, describe, words } from '../src/locate.js';

const repo = path.join(WORK, 'locate');
const make = (files) => { fs.rmSync(repo, { recursive: true, force: true }); for (const [f, s] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), s); } return Object.keys(files); };
const pad = (n) => Array.from({ length: n }, (_, i) => `const filler${i} = ${i};`).join('\n');

test('points at the right file and line', () => {
  const files = make({
    'src/cart.js': `${pad(200)}\nexport function removeItem(cart, id) {\n  cart.items.splice(cart.items.findIndex((x) => x.id === id), 1);\n}\n`,
    'src/user.js': 'export function rename(user, name) { user.name = name; }\n', 'src/anim.js': 'function tick() { requestAnimationFrame(tick); }\n',
    'test/cart.test.js': 'removeItem(cart, 1); removeItem(cart, 2); // cart item remove\n', 'package-lock.json': '{"cart":"cart item remove"}', 'logo.png': 'cart',
  });
  const [first] = locate(repo, files, 'Removing an item that is not in the cart deletes the last item', '');
  assert.equal(first.file, 'src/cart.js'); assert.ok(Math.abs(first.spots[0].line - 201) <= 40); assert.match(describe([first]), /removeItem/);
  assert.equal(locate(repo, files, 'Laptop gets hot and slow', '')[0].file, 'src/anim.js'); // symptom, not code words
  assert.equal(locate(repo, files, 'Crash', 'TypeError at src/user.js:1')[0].file, 'src/user.js');
  assert.ok(!locate(repo, files, 'cart item', '').some((h) => /lock|png/.test(h.file)));
  assert.deepEqual(locate(repo, files, '', ''), []);
});
test('stays small on a big repo', () => {
  const big = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`src/m${i}.js`, `export function thing${i}(order) {}\n` + pad(4000)]));
  const files = make(big), before = process.memoryUsage().rss, t = Date.now(), hits = locate(repo, files, 'order total is wrong', '');
  assert.ok(hits.length <= 6 && describe(hits).length < 2400);
  assert.ok((process.memoryUsage().rss - before) / 1048576 < 250, 'memory'); assert.ok(Date.now() - t < 10000, 'time');
  fs.rmSync(repo, { recursive: true });
});
test('splits code names into words', () => assert.deepEqual(words('removeCartItem').sort(), ['cart', 'item', 'remove', 'removecartitem']));
test('the model\'s guess at code words changes the ranking', () => {
  const files = make({ 'a.js': 'function paint() { redrawBoard(); }\n', 'b.js': 'function save() { writeDisk(); }\n' });
  assert.equal(locate(repo, files, 'It feels broken', '', { extra: ['redrawBoard'] })[0].file, 'a.js'); fs.rmSync(repo, { recursive: true });
});

test('real file names are shown, most relevant first, within a size', async () => {
  const { fileNames } = await import('../src/agent.js');
  const out = fileNames(['a.js', 'b.py', 'x.png', 'dist/c.js'], ['b.py']);
  assert.match(out, /names:\nb\.py\na\.js$/); assert.equal(fileNames([]), '');
  assert.ok(fileNames(Array.from({ length: 5000 }, (_, i) => `src/f${i}.ts`)).length < 1950);
});
