import { maxMemoryGB, settings } from './config.js';
import { overview } from './compat.js';
import { baseOf, chooseHelper, findHelper, mine, removeHelper } from './helpers.js';
import { stats, unload } from './model.js';
import { byItself } from './ondisk.js';
import { fetchModel, freeDisk, HUB, SPARE } from './suggest.js';

// What both apps can do with helpers. `need` throws when the app may not go online, `free` when a model is busy, and
// `test` measures a model with and without its helper.
export function helperApi({ need = () => {}, free, test }) {
  // Models on this Mac that a helper could be for, with what they need when it runs along.
  const all = async () => (await overview({ usedGB: stats.memoryGB })).models.filter((m) => m.format === 'GGUF' && ['good', 'slow'].includes(m.fit)).map((m) => ({ ...m, needsGB: m.needsGB + (m.helperGB ? 0 : mine(m.id)?.GB || 0) }));
  return {
    // Right after its download.
    async measure(h) { const m = (await all()).find((x) => h.name === `Helper for ${baseOf(x.id)}`); if (m) await test(m); },
    api: {
      // They are looked for only when the person asks, because the names of the models go to Hugging Face.
      'GET find-helpers': async () => {
        need(); const out = [], disk = freeDisk();
        for (const m of await all()) {
          const h = !mine(m.id) && await findHelper(m.id, HUB); if (!h) continue; const gb = m.needsGB + h.bytes / 1024 ** 3;
          out.push({ model: m.id, name: m.name, by: h.by, sizeGB: h.bytes / 1e9, page: `https://huggingface.co/${h.repo}`, byItself: byItself(m.id), blocked: gb > maxMemoryGB ? 'Together they need more memory than this Mac can give' : gb > settings.memoryCapGB ? `Set your memory limit to ${Math.ceil(gb * 2) / 2} GB first` : disk < h.bytes + SPARE ? 'Not enough free disk space' : '' });
        }
        return { helpers: out };
      },
      'POST get-helper': async (_, b) => { need(); const m = (await all()).find((x) => x.id === b.model), h = m && await findHelper(m.id, HUB); if (!h) throw new Error('There is no helper for that model.'); fetchModel(h, String(b.token || '')); },
      'POST use-helper': (_, b) => { chooseHelper(String(b.model), !!b.on); try { free(); } catch { return; } unload(); }, // a model at work keeps going, and changes the next time it loads
      'POST remove-helper': (_, b) => { free(); unload(); removeHelper(String(b.model)); },
      'POST test-helper': async (_, b) => { free(); const m = (await all()).find((x) => x.id === b.model && mine(x.id)); if (!m) throw new Error('That helper cannot be measured now.'); await test(m); },
    },
  };
}
