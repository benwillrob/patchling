import path from 'node:path';
import fs from 'node:fs';
import { HOME, settings, readJSON, writeJSON } from '../config.js';
import { app, stats } from '../model.js';
import { contextFor, weightsGB } from '../memory.js';
import { isRemote, roomOf } from '../remote.js';

// How long a chat can get. llama.cpp sets the space for it aside when a model loads and writes in its log how much
// that took, which is often far less than the careful guess made for fixes. So after the first time the real figure is used.
const file = path.join(HOME, 'rooms.json'), known = readJSON(file, {});
const SPARE = 0.9, REPLY = 5000; // GB for everything that is not the model or the chat, and tokens model.js adds for the answer
export function learn(model, log) {
  const cells = +log.match(/llama_context: n_ctx\s*=\s*(\d+)/)?.[1], most = +log.match(/n_ctx_train\s*=\s*(\d+)/)?.[1];
  const mb = [...log.matchAll(/(?:KV|RS) buffer size\s*=\s*([\d.]+) MiB/g)].reduce((n, m) => n + +m[1], 0);
  if (!cells || !mb) return false;
  known[model] = { perToken: mb / 1024 / cells, most: most || 0 }; try { writeJSON(file, known); } catch {}
  return true;
}
export function room(model, limitGB = settings.memoryCapGB) {
  const k = known[model]; if (!k) return 0;
  const fits = (limitGB * 0.97 - weightsGB(model) - SPARE) / k.perToken - REPLY, most = Math.min(settings.maxContext, k.most ? k.most - REPLY : Infinity);
  return Math.round(Math.max(4000, Math.min(most, fits)));
}
export const learned = (model) => { if (known[model] || !/\.gguf$|\/blobs\//.test(model)) return; try { learn(model, fs.readFileSync(path.join(HOME, 'model.log'), 'utf8')); } catch {} };
app.name = 'Patchling Code'; app.room = room;
// What fits now: what the loaded model was given, or what it will get.
export const budget = (model) => (isRemote(model) ? roomOf() : 0) || stats.context || room(model) || contextFor(weightsGB(model), settings.memoryCapGB, settings.maxContext);
