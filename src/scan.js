import fs from 'node:fs';
import path from 'node:path';
import { CODE, SKIP, TEST } from './locate.js';

// Finds code that commonly causes the kind of problem reported, before the model reads anything.
// Each sign is a known mechanism, so the model starts from a short list of lines instead of searching.
const SLOW = /\b(cpu|gpu|thermal|throttl\w*|overheat\w*|heat|hot|battery|fans?|resources?|usage|lag\w*|slow\w*|performance|freez\w*|hang\w*|stutter\w*|animations?)\b/i;
const LEAK = /\b(leak\w*|out of memory|oom|memory)\b/i;
const LIST = /\b(lists?|items?|entr(y|ies)|remov\w*|delet\w*|last|tags?|shared?|accumulat\w*|longer|duplicat\w*|again|every|order|sort\w*)\b/i;
const DATE = /\b(dates?|days?|months?|time ?zones?|hours?|calendar|midnight|daylight)\b/i;
const MONEY = /\b(prices?|totals?|cents?|round\w*|decimal\w*|sums?|amounts?|digits?)\b/i;
const SIGNS = [
  { when: SLOW, find: /\bsetInterval\s*\(/, note: 'repeating timer', weight: 5, stop: /\bclearInterval\b/ },
  { when: SLOW, find: /\brequestAnimationFrame\s*\(/, note: 'runs every frame', weight: 4, stop: /\bcancelAnimationFrame\b/ },
  { when: SLOW, find: /\bwhile\s*\(?\s*(true|1|True)\b/, note: 'endless loop', weight: 4 },
  { when: SLOW, find: /animation[\w-]*\s*:[^;]*\binfinite\b/, note: 'animation that never ends', weight: 3 },
  { when: SLOW, find: /new (Mutation|Resize|Intersection)Observer\s*\(/, note: 'runs on page changes', weight: 2, stop: /\.disconnect\(/ },
  { when: SLOW, find: /addEventListener\(\s*['"](scroll|mousemove|pointermove|resize|wheel)['"]/, note: 'runs many times a second', weight: 2 },
  { when: SLOW, find: /\b(n_?threads|num_?threads|hardwareConcurrency)\b/i, note: 'sets how many processor cores are used', weight: 2 },
  { when: SLOW, find: /\b(readFileSync|execSync|spawnSync)\s*\(/, note: 'blocks everything while it runs', weight: 1 },
  { when: LEAK, find: /\bsetInterval\s*\(/, note: 'repeating timer', weight: 3, stop: /\bclearInterval\b/ },
  { when: LEAK, find: /\baddEventListener\s*\(/, note: 'listener', weight: 1, stop: /\bremoveEventListener\b/ },
  { when: LIST, find: /\bdef\s+\w+\([^)]*=\s*(\[\]|\{\}|list\(\)|dict\(\))/, note: 'default value shared between calls', weight: 5 },
  { when: LIST, find: /\.splice\(\s*[^,)]*(indexOf|findIndex)/, note: 'removes the last item when nothing matches', weight: 5 },
  { when: LIST, find: /\b(findIndex|indexOf)\s*\(/, note: 'gives -1 when nothing matches', weight: 2 },
  { when: LIST, find: /\.sort\(\s*\)/, note: 'sorts numbers as text', weight: 2 },
  { when: DATE, find: /\bgetMonth\(\)|\bgetTimezoneOffset\(|\btoISOString\(\)|\bdatetime\.(now|utcnow)\(\)|new Date\(\s*['"`\w]/, note: 'date or time zone handling', weight: 2 },
  { when: MONEY, find: /\bMath\.(round|floor|ceil)\(|\.toFixed\(|\bparseInt\(|\/\s*100\b|%\s*100\b/, note: 'rounding or number formatting', weight: 2 },
];

export function scan(repo, files, text, { top = 10 } = {}) {
  const signs = SIGNS.filter((s) => s.when.test(text)), found = []; let bytes = 0;
  if (!signs.length) return [];
  for (const f of files) {
    if (!CODE.test(f) || SKIP.test(f) || TEST.test(f) || bytes > 80e6) continue;
    let code; try { const s = fs.lstatSync(path.join(repo, f)); if (!s.isFile() || s.size > 400000) continue; code = fs.readFileSync(path.join(repo, f), 'utf8'); } catch { continue; }
    bytes += code.length;
    const here = signs.filter((s) => s.find.test(code)); if (!here.length) continue;
    const lines = code.split('\n');
    for (const s of here) {
      const never = s.stop && !s.stop.test(code); let n = 0;
      for (let i = 0; i < lines.length && n < 3; i++) {
        if (lines[i].length > 2000 || /^\s*(\/\/|#|\*|\/\*)/.test(lines[i]) || !s.find.test(lines[i]) || found.some((x) => x.file === f && x.line === i + 1)) continue;
        n++; found.push({ file: f, line: i + 1, code: lines[i].trim().slice(0, 110), note: s.note + (never ? ', never stopped in this file' : ''), weight: s.weight + (never ? 2 : 0) });
      }
    }
  }
  return found.sort((a, b) => b.weight - a.weight).slice(0, top);
}
export const list = (found) => found.map((x) => `${x.file}:${x.line} (${x.note}): ${x.code}`).join('\n');
