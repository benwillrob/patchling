import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from '../src/config.js';
import { rank, choices, quoted } from '../src/pieces.js';
import { pieceAt } from '../src/rewrite.js';
import { missing, parseVerdict } from '../src/agent.js';

test('code between the functions of a big component can be chosen', () => {
  const repo = path.join(WORK, 'loose'), file = 'Standings.jsx'; fs.mkdirSync(repo, { recursive: true });
  const filler = (n) => Array.from({ length: n }, (_, i) => `  const pick${i} = (row) => {\n    return row.points + ${i};\n  };\n`).join('\n');
  const text = `import React from 'react';\nimport { nextRace as unused } from './races.js';\n\nexport default function Standings({ year }) {\n${filler(12)}\n  const nextRace = useMemo(() => find(year), [year]);\n  const label = 'x';\n\n${filler(12)}\n  return (\n    <div>\n      {nextRace && (\n        <p>{nextRace.name}</p>\n      )}\n    </div>\n  );\n}\n`;
  fs.writeFileSync(path.join(repo, file), text);
  const title = 'Next race strip shown for a finished season', body = '`nextRace` is still shown when the season is over.', spots = rank(repo, [{ file, score: 1 }], title, body), list = choices(repo, spots);
  const at = (s) => text.split('\n').findIndex((l) => l.includes(s)) + 1, offered = (n) => list.slice(0, 3).some((c) => c.line === n);
  assert.ok(offered(at('const nextRace')) && offered(at('{nextRace && (')), JSON.stringify(list.map((c) => c.line)));
  assert.ok(!list.some((c) => c.line <= 2)); // imports are never the bug
  fs.rmSync(repo, { recursive: true });
});
test('finds what a report quotes', () => {
  assert.deepEqual(quoted('Open `nextRace` and "Banner próxima carrera" in `src/a.jsx`. See toggleMute.'), ['nextRace', 'Banner próxima carrera', 'toggleMute']);
});
test('a fix that is only partly done says what is missing', () => {
  const a = 'ASKED: a\nDOES: Guards zero.\nVERDICT: PARTLY\nMISSING: It must also reset the frame when it unmounts.';
  assert.equal(parseVerdict(a), 'NO'); assert.match(missing(a), /reset the frame/); assert.equal(missing('ASKED: a\nDOES: b\nVERDICT: NO\nMISSING: everything about it'), '');
});
test('a wide piece is the whole function around the first one', () => {
  const repo = path.join(WORK, 'wide'); fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'a.js'), `function outer() {\n${'  step();\n'.repeat(20)}  function inner() {\n    go();\n  }\n${'  step();\n'.repeat(20)}}\n`);
  assert.equal(pieceAt(repo, 'a.js', 23).name, 'inner'); assert.equal(pieceAt(repo, 'a.js', 23, true).name, 'outer'); fs.rmSync(repo, { recursive: true });
});
