import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.js';

// A helper is a tiny model made for one big model. It guesses the next few words and the big model checks them
// all at once, which is quicker than writing them one by one. Wrong guesses are thrown away, so answers stay as good.
// Each one is pinned to an exact version, like the models in suggest.js, and is downloaded the same way.
export const HELPERS_DIR = path.join(HOME, 'helpers');
export const HELPERS = [
  { id: 'helper-gpt-oss-20b', name: 'Helper for gpt-oss 20B', match: /gpt-oss-20b.*\.gguf$/i, repo: 'EntityDeletr/gpt-oss-20b-DFlash-GGUF', rev: '93855ebf850a9b9fe189d48fef06b8adbab80178', file: 'gpt-oss-20b-DFlash.gguf', bytes: 598561600, type: 'draft-dflash' },
  { id: 'helper-glimmer-1.5-30b', name: 'Helper for Muse Glimmer 1.5 30B', match: /glimmer-1\.5-30b.*\.gguf$/i, repo: 'unsloth/Muse-Glimmer-1.5-30B-GGUF', rev: '3fd47b689ebdc2e160b537717cae869a85e1811a', file: 'dflash-Muse-Glimmer-1.5-30B-Q4_K_M.gguf', bytes: 1883987232, type: 'draft-dflash2' },
].map((h) => ({ ...h, dir: path.join(HELPERS_DIR, h.id) }));

const fileOf = (h) => path.join(h.dir, h.file);
const here = (h) => { try { return fs.statSync(fileOf(h)).size === h.bytes; } catch { return false; } };
const made = (model) => HELPERS.find((h) => h.match.test(path.basename(model || '')));
// The helper a model will run with, when it has been downloaded.
export function helperFor(model) {
  const h = made(model); return h && here(h) ? { file: fileOf(h), GB: h.bytes / 1024 ** 3, args: ['--spec-type', h.type, '-md', fileOf(h), '-ngld', '999', ...(h.args || [])] } : null;
}
// For the Models page: the helpers that suit a model that is installed and can run here.
export function helpersFor(models, freeDisk = Infinity) {
  return HELPERS.flatMap((h) => {
    const m = models.find((x) => x.format === 'GGUF' && x.fit !== 'no' && made(x.id) === h); if (!m) return [];
    const have = here(h), short = h.bytes + 5 * 1024 ** 3 - freeDisk;
    return [{ id: h.id, name: h.name, note: h.note || '', sizeGB: h.bytes / 1e9, installed: have, page: `https://huggingface.co/${h.repo}`, blocked: !have && short > 0 ? `Needs ${Math.ceil(short / 1e9)} GB more free disk space` : '' }];
  });
}
export function removeHelper(id) {
  const h = HELPERS.find((x) => x.id === id); if (!h) throw new Error('Unknown helper.');
  fs.rmSync(h.dir, { recursive: true, force: true });
}
