import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from '../config.js';
import { eyes, lookAt } from './eyes.js';

// Pictures the person pastes into a chat. Each is kept once, under a name made from what is in it, so a copy of a chat can
// share it. A message has the paths of its pictures, and the model calls them attached-1, attached-2 and so on.

const DIR = path.join(HOME, 'pictures'), MOST = 5, PNG = '89504e470d0a1a0a';
export function keepPictures(pictures) {
  if (!Array.isArray(pictures) || !pictures.length) return [];
  if (!eyes()) throw new Error('No vision model is picked, so pictures cannot be seen. Pick one on the Models page, then send this again.');
  if (pictures.length > MOST) throw new Error(`Send at most ${MOST} pictures at once.`);
  const all = pictures.map((p) => Buffer.from(String(p), 'base64')); if (all.some((b) => b.subarray(0, 8).toString('hex') !== PNG)) throw new Error('That picture could not be read.');
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  return all.map((b) => { const f = path.join(DIR, `${crypto.createHash('sha256').update(b).digest('hex').slice(0, 24)}.png`); if (!fs.existsSync(f)) fs.writeFileSync(f, b, { mode: 0o600 }); return f; });
}
export const picturesOf = (c) => c.items.flatMap((i) => i.pictures || []);
// Deletes the ones that no chat shows any more.
export function dropPictures(gone, chats) { const used = new Set([...chats].flatMap((c) => [...picturesOf(c), ...c.live.queue.flatMap((q) => q.pictures || [])])); for (const f of gone) if (!used.has(f) && path.dirname(f) === DIR) fs.rmSync(f, { force: true }); }

export const attached = (c, name) => { const n = String(name).match(/^attached[-_ ]?(\d+)(?:\.png)?$/i)?.[1]; return n ? picturesOf(c)[n - 1] : undefined; };
export const lookAttached = (file, question, signal) => { let png; try { png = fs.readFileSync(file, 'base64'); } catch { throw new Error('That picture is no longer there.'); } return lookAt(png, question, signal); };
