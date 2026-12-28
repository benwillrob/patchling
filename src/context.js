import fs from 'node:fs';
import path from 'node:path';
import { show } from './pieces.js';
import { pieceAt } from './rewrite.js';
import { testFileFor, sample } from './prove.js';
import { TEST } from './locate.js';

// What surrounds a piece of code. It is read-only: the model may change just the piece, but it has to see
// how things are set up and called, or it guesses. A small file is shown whole. Of a large one it sees the
// top, what the piece uses, who calls it, and the names of the other functions.
export function surroundings(repo, files, { file, line }, { tests = false, max = 6000 } = {}) {
  const text = fs.readFileSync(path.join(repo, file), 'utf8'), piece = pieceAt(repo, file, line), out = [];
  let parts = []; try { parts = show(repo, files, { path: file, line }, { max: max + 1000 }).split(/\n\n(?=== |Called from:|Functions in this file:)/).slice(1); } catch {}
  if (text.length <= max) out.push(`== the whole of ${file}\n${text.trimEnd()}`, ...parts.filter((x) => x.startsWith('Called from:')));
  else {
    const top = text.split('\n').slice(0, Math.min(20, Math.max(0, (piece?.start || 21) - 1))).join('\n').slice(0, 1200).trimEnd();
    out.push(top && `== the top of ${file}\n${top}`, ...parts);
  }
  // Functions it uses from the project's other files.
  const brought = [...text.matchAll(/^\s*(?:import\b[^;]*?from\s*['"].*|import\s.*|from\s.*|(?:const|let|var)\b.*\brequire\(.*)$/gm)].map((m) => m[0]).join('\n');
  const used = [...new Set([...(piece?.code || '').matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]))].filter((n) => n.length > 2 && new RegExp(`(^|[^\\w$])${n.replace(/\$/g, '\\$')}(?![\\w$])`).test(brought));
  const others = files.filter((f) => f !== file && !TEST.test(f));
  for (const name of used.slice(0, 3)) try { out.push(show(repo, others, { name }, { max: 1200, related: false }).slice(0, 1200)); } catch {}
  const near = tests && testFileFor(repo, files.filter((f) => TEST.test(f)), file, piece?.name);
  if (near) out.push(`== how ${near} calls this code. It may expect the faulty behaviour\n${sample(fs.readFileSync(path.join(repo, near), 'utf8'), 2000)}`);
  return out.filter(Boolean).join('\n\n').slice(0, max + 4000);
}
