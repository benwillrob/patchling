import { exec } from './exec.js';
import path from 'node:path';
import { clip } from './tools.js';

// Work happens in cycles. Each one fits in memory, and hands short notes to the next instead of
// trimming a long conversation. The model writes what it thinks; this file adds what is certain.

export const ASK_NOTES = `This working session is full, so you will carry on in a fresh one that only has your notes. Write them now, under 150 words, as plain text without calling a tool:
- What you know about the cause, with file names and line numbers.
- What you checked and ruled out.
- The exact next step.`;
export const DEFERRED = 'Not run yet: there is no room left in this session. It will run first in the next one.';

// Roughly how much each tool can return, in tokens. Things that do not fit wait for their own cycle.
const WANT = { show_code: 2000, read_file: 1800, run: 1500, search: 900, list_files: 700, browser: 1500, web_search: 900, web_fetch: 2000 };
export const fits = (name, room, fresh) => fresh || room >= (WANT[name] || 150);

export function createCaseFile(dir) {
  const read = new Map(), searches = []; let notes = '', check = '';
  return {
    cycle: 1,
    saw(name, args, result) {
      if (/^Error/.test(result)) return;
      if (name === 'read_file') { const n = [...result.matchAll(/^(\d+)\t/gm)]; if (n.length) read.set(args.path, [...(read.get(args.path) || []), `${n[0][1]}-${n.at(-1)[1]}`].slice(-5)); }
      if (name === 'show_code') for (const m of result.matchAll(/^== (.+):(\d+-\d+) /gm)) read.set(m[1], [...(read.get(m[1]) || []), m[2]].slice(-5));
      if (name === 'search') { searches.push(`"${String(args.pattern).slice(0, 60)}" (${/^No matches/.test(result) ? 'nothing' : 'found'})`); if (searches.length > 8) searches.shift(); }
      if (name === 'run') check = `${String(args.command).slice(0, 100)}: ${result.split('\n')[0]}`;
    },
    write(text) { const t = (text || '').trim(); if (t) notes = clip(t, 1600); return notes; },
    async summary() {
      const cwd = path.join(dir, 'repo'), git = async (...a) => (await exec('git', a, { cwd })).stdout.trim();
      const diff = await git('diff', '--no-color', '--no-ext-diff', '--no-textconv', 'HEAD').catch(() => ''), added = await git('ls-files', '-o', '--exclude-standard').catch(() => '');
      return [
        `\n\nThis is session ${this.cycle}. You already worked on this; carry on from here and do not start over.`,
        notes && `Your notes:\n${notes}`,
        read.size && `Already read (read again only if you need the exact text): ${[...read].slice(-12).map(([f, r]) => `${f} ${r.join(', ')}`).join('; ')}`,
        searches.length && `Already searched: ${searches.join('; ')}`,
        check && `Last command: ${check}`,
        diff || added ? `Your changes so far, already saved in the files:\n${clip([diff, added && `New files: ${added}`].filter(Boolean).join('\n'), 3000)}` : 'You have not changed any files yet.',
      ].filter(Boolean).join('\n\n');
    },
  };
}
