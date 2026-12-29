import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { HOME, readJSON, writeJSON } from './config.js';

// Models that would not load on this Mac, and why, so they are never recommended again. It counts for that very file
// and that version of llama.cpp only: a new download or an update gets a new chance.
const file = path.join(HOME, 'broken.json'), all = readJSON(file, {});
let runner; const version = () => { if (runner === undefined) try { runner = fs.realpathSync(execFileSync('/usr/bin/which', ['llama-server'], { encoding: 'utf8' }).trim()); } catch { runner = ''; } return runner; };
const size = (id) => { try { return fs.statSync(id).size; } catch { return 0; } };
export const broken = (id) => { const b = all[id]; return b && b.size === size(id) && b.version === version() ? b.why : ''; };
// Reads in the log of llama.cpp why a model did not load. Being short on memory says nothing about the model.
export function whyNot(log) { const l = log.match(/error loading model: (.+)/)?.[1] || ''; return !l || /alloc|memory|buffer/i.test(l) ? '' : /not found|missing|wrong number of tensors|not within the file|corrupt|magic/i.test(l) ? 'Parts of this model are missing from its file' : /unknown model architecture|unknown pre-tokenizer|unknown.*type/i.test(l) ? 'Your llama.cpp does not support this model yet' : 'llama.cpp cannot load this model'; }
export function cannotLoad(id, why) { all[id] = { why, size: size(id), version: version() }; try { writeJSON(file, all); } catch {} }
