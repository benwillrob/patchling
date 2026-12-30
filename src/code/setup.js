import fs from 'node:fs';
import path from 'node:path';
import { HOME, readJSON, writeJSON } from '../config.js';
import { isRemote } from '../remote.js';
import { labelled } from '../labels.js';

// Every model has its own ways: how it marks its thoughts, how it calls a tool, whether it can fill in a list. So a model is
// tried out once, with two small jobs, before its first chat or right after its download. What comes out is kept, and chats
// follow it. A model on a team's server was tried when that server was set up.
const file = path.join(HOME, 'setups.json'), all = readJSON(file, {});
// Another version of the same model is tried again.
const markOf = (id) => { try { const s = fs.statSync(fs.statSync(id).isDirectory() ? path.join(id, 'config.json') : id); return `1:${s.size}:${Math.round(s.mtimeMs)}`; } catch { return ''; } };
export const setupOf = (id) => (Object.hasOwn(all, id) ? all[id] : null);
export const forget = (id) => { delete all[id]; writeJSON(file, all); };
export const known = (id) => isRemote(id) || !id || (!!setupOf(id) && setupOf(id).mark === markOf(id));

const tool = (name, description, properties, required) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });
const READ = tool('read_file', 'Read a file.', { path: { type: 'string', description: 'File' } }, ['path']);
const TODO = tool('todo', 'Show the person your to-do list.', { items: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, status: { type: 'string', enum: ['todo', 'doing', 'done'] } }, required: ['text', 'status'] } } }, ['items']);
const RULES = { role: 'system', content: 'You are a coding assistant. You work with tools.' };
const inputOf = (k) => { try { return JSON.parse(k.function.arguments || '{}'); } catch { return {}; } };

// Reads a file with a tool, and then says what was in it. Gives back what went wrong.
async function job(say, read) {
  const messages = [RULES, { role: 'user', content: 'Read the file notes.txt with the tool read_file. Then tell me which animal is in it.' }], m = await say(messages, [READ]), calls = read(m), k = calls.find((x) => x.function.name === 'read_file' && /notes\.txt/.test(String(inputOf(x).path ?? inputOf(x).file_path ?? '')));
  if (!k) return 'it did not manage to use a tool';
  const id = k.id || 'call_0'; messages.push({ role: 'assistant', content: m.tool_calls?.length ? m.content || '' : '', ...(m.reasoning_content && { reasoning_content: m.reasoning_content }), tool_calls: [{ ...k, id }] }, { role: 'tool', tool_call_id: id, content: 'The heron sleeps.' });
  const text = (await say(messages, [READ])).content || ''; return !/heron/i.test(text) ? 'it did not use what a tool told it' : labelled(text) ? 'its thoughts cannot be told apart from its answer' : '';
}
const list = async (say) => (await say([RULES, { role: 'user', content: 'Make a to-do list with the tool todo. It has two steps: Read the code, Fix the bug.' }], [TODO])).tool_calls?.some((k) => k.function.name === 'todo' && Array.isArray(inputOf(k).items)) || false;

let running = null;
export const stopSetup = async () => { const r = running; if (r?.alone) { r.stop.abort(); await r.work.catch(() => {}); } };
// `ask` is how a chat asks a model, and `read` finds the tools it wants to use. Gives back what is known about the model.
// One that runs by itself after a download (`alone`) makes way for a chat.
export async function setUp(id, { signal, ask, read, alone = false, onStart = () => {} }) {
  while (running && running.id !== id) { if (running.alone) await stopSetup(); else await running.work.catch(() => {}); if (signal?.aborted) throw new Error('stopped'); }
  if (known(id) || process.env.PATCHLING_NO_SETUP) return setupOf(id); onStart();
  if (running && !running.alone) { await running.work.catch(() => {}); if (signal?.aborted) throw new Error('stopped'); return setupOf(id); } if (running) await stopSetup();
  if (known(id)) return setupOf(id);
  const stop = new AbortController(), both = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal, me = running = { id, alone, stop };
  me.work = (async () => {
    const say = (think) => async (messages, tools) => (await ask(messages, tools, { signal: both, model: id, think, maxTokens: 1500, onDelta: () => {}, temperature: 0.3 })).message;
    // Once can be bad luck, so each way gets a second try. Without thinking first is the other way.
    let problem = '', think = null; for (const way of [true, true, false, false]) { problem = await job(say(way), read); if (!problem) { think = way; break; } }
    const r = { mark: markOf(id), ok: think !== null, think: think !== false, list: think === null || await list(say(think)) || await list(say(think)), problem }; all[id] = r; writeJSON(file, all); return { ...r, isNew: true };
  })().finally(() => { if (running === me) running = null; });
  return me.work;
}
