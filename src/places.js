import fs from 'node:fs';
import path from 'node:path';

// Reports often name every line that has to change: "src/a.ts:12, :40", "a.ts lines 3 and 9" or a link that ends in
// a.ts#L12-L15. Those are the best clues there are, so each one is followed until it has been dealt with.
const FILE = /[\w@.\-/\\[\]()]*[\w\])]\.[a-z]{1,6}\b/gi;
const NUMBERS = /^((?:[`'")\]]|\s)*(?:,|and\b|&|\(|at\b)?\s*[`'"([]*(?:#L|:L?|L(?=\d)|lines?\s+L?))(\d{1,6})(?::\d+)?(?:\s*(?:-|–|to)\s*L?(\d{1,6}))?((?:\s*(?:,|and|&)\s*L?\d{1,6}\b(?!\s*[%\w.]))*)/i;
export function linesAt(text, find) {
  const out = [], add = (file, a, b) => { a = +a; b = Math.min(+b || a, a + 30); if (a > 0 && !out.some((o) => o.file === file && a >= o.line && b <= o.end)) out.push({ file, line: a, end: Math.max(a, b) }); };
  // Code blocks hold logs and crash reports: those lines say where it went wrong, not what to change. The words of a link repeat its address.
  const plain = text.replace(/```[^]*?(```|$)/g, ' ').replace(/\[[^\]\n]*\]\((https?:[^)\s]*#L\d[^)\s]*)\)/g, ' $1 ').replace(/https?:\/\/[^\s)]*?\/(?:blob|tree)\/[^/\s]+\//g, ' ');
  for (const m of plain.matchAll(FILE)) {
    const files = find(m[0]); if (files.length !== 1) continue;
    let rest = plain.slice(m.index + m[0].length), n;
    while ((n = rest.match(NUMBERS))) {
      add(files[0], n[2], n[3]); for (const x of n[4].match(/\d+/g) || []) add(files[0], x);
      rest = rest.slice(n[0].length);
    }
  }
  return out;
}

const read = (repo, file) => { try { return fs.readFileSync(path.join(repo, file), 'utf8').split('\n'); } catch { return null; } };
// Remembers a line by its text and what is around it, since every change moves the lines below it. Gives its line
// now, or 0 when it was changed.
export function mark(repo, { file, line, end = line }, near = 1) {
  const old = read(repo, file); if (!old || line > old.length) return () => 0;
  const from = Math.max(1, line - near), block = old.slice(from - 1, Math.min(old.length, end + near * 2));
  return () => {
    const now = read(repo, file); if (!now) return 0;
    const moved = Math.abs(now.length - old.length) + 3; let best = 0;
    for (let i = Math.max(0, from - 1 - moved); i <= Math.min(now.length - block.length, from - 1 + moved); i++) {
      if (block.every((l, k) => now[i + k] === l) && (!best || Math.abs(i + 1 - from) < Math.abs(best - from))) best = i + 1;
    }
    return best && best + line - from;
  };
}
// "3, 5" or "4 - because": the numbers an answer starts with.
export function parseMany(text, count, most = 4) {
  const line = text.split('\n').find((l) => /\d/.test(l)) || '', m = line.match(/^\D{0,12}?((?:\d+\b\s*(?:,|and|&)?\s*)+)/i);
  return [...new Set((m?.[1].match(/\d+/g) || []).map(Number))].filter((n) => n >= 1 && n <= count).slice(0, most).map((n) => n - 1);
}
// Whether an answer that says YES quotes code that is really in this piece. Models often copy only a part of the line.
export function quotes(answer, code) {
  const flat = (x) => x.replace(/[`\s]/g, ''), all = flat(code), after = answer.slice(Math.max(0, answer.search(/\bYES\b/)));
  return after.split('\n').map(flat).some((l) => l.length >= 20 && all.includes(l));
}
