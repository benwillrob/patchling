import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from '../src/config.js';
import { surroundings } from '../src/context.js';

test('shows what is around a piece without the model having to ask', () => {
  const repo = path.join(WORK, 'context'), put = (f, s) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), s); return f; };
  const cart = "import {\n  parsePrice,\n  other,\n} from './money.js';\nexport class Cart {\n  add(name, price) {\n    this.items.push(parsePrice(price));\n  }\n  remove(name) {\n    this.items.pop();\n  }\n}\n";
  const files = [put('src/money.js', "export function parsePrice(text) {\n  return +text.replace('$', '');\n}\n"), put('src/cart.js', cart), put('test/cart.test.js', "import { Cart } from '../src/cart.js';\ntest('adds', () => {\n  new Cart().add('Tea', '$1.00');\n});\n")];
  const small = surroundings(repo, files, { file: 'src/cart.js', line: 10 }, { tests: true });
  assert.match(small, /the whole of src\/cart\.js[\s\S]*add\(name, price\)/); assert.match(small, /add\('Tea', '\$1\.00'\)/);
  assert.match(surroundings(repo, files, { file: 'src/cart.js', line: 7 }), /src\/money\.js:1-3 parsePrice/);
  // Too long to show whole: the top, the helper it uses, its caller and the other names, but not their code.
  const filler = Array.from({ length: 120 }, (_, i) => `function filler${i}(row) {\n  return row.value + ${i}; // UNRELATED code that is long enough to matter\n}\n`).join('\n');
  files.push(put('src/big.js', `import { parsePrice } from './money.js';\nconst RATE = 2;\n\nfunction half(n) {\n  return n / 2;\n}\n\n${filler}\nexport function price(text) {\n  return half(parsePrice(text)) * RATE;\n}\n\nexport function page() {\n  return price('$4');\n}\n`));
  const at = fs.readFileSync(path.join(repo, 'src/big.js'), 'utf8').split('\n').findIndex((l) => l.includes('half(parsePrice')) + 1, big = surroundings(repo, files, { file: 'src/big.js', line: at });
  assert.match(big, /const RATE = 2/); assert.match(big, /half, used above/); assert.match(big, /return price\('\$4'\)/); assert.match(big, /Functions in this file: .*filler5/); assert.match(big, /parsePrice \(complete\)/);
  assert.ok((big.match(/UNRELATED/g) || []).length < 8); assert.ok(big.length <= 10000);
  fs.rmSync(repo, { recursive: true });
});
