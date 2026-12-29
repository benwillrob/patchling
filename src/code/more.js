import { settings, saveSettings, modelPath } from '../config.js';
import { clip } from '../tools.js';
import { budget } from './room.js';
import { decide } from './rules.js';
import { skillFile, skills } from './extras.js';
import { callMcp, connect } from './mcp.js';
import { checkUrl, find, page } from './web.js';
import { outputOf, startTask, stopTask } from './tasks.js';
import { ask, doing, helper, label, permit, put, size, tmpOf, touch } from './chat.js';

// The tools beyond files and commands.
const fn = (name, description, properties, required) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });
const str = (description) => ({ type: 'string', description });
export const MORE = [
  fn('todo', 'Show the person your to-do list. Send the whole list each time.', { items: { type: 'array', items: { type: 'object', properties: { text: str('Step'), status: { type: 'string', enum: ['todo', 'doing', 'done'] } }, required: ['text', 'status'] } } }, ['items']),
  fn('ask_person', 'Ask the person one question, only when you cannot go on without their choice.', { question: str('Question'), options: { type: 'array', items: { type: 'string' }, description: 'Up to 4 short answers to pick from' } }, ['question']),
  fn('agent', 'Give a helper one task, such as a broad search. It works in its own chat and comes back with a report, which keeps this chat short.', { task: str('The task, with all it needs to know'), agent: str('Name of a special helper, if one fits') }, ['task']),
  fn('web_search', 'Search the web.', { query: str('Words') }, ['query']),
  fn('web_fetch', 'Read a web page as text.', { url: str('Address') }, ['url']),
  fn('background', 'See what a background command printed, or stop it.', { id: str('Its id, such as b1'), stop: { type: 'boolean' } }, ['id']),
  fn('skill', 'Load the instructions of a skill, or one of its other files.', { name: str('Skill'), file: str('Another file of it') }, ['name']),
  fn('mcp', 'Use a tool of an MCP server. Without tool, it shows what its tools take.', { server: str('Server'), tool: str('Tool'), arguments: { type: 'object', description: 'What the tool takes' } }, ['server']),
];
const room = (c, most = 9000) => Math.max(1500, Math.min(most, (budget(modelPath()) - size(c) - 1500) * 3));
const mode = (c) => (c.parent || c).mode;

export const more = {
  todo(c, a) {
    let list = a.items; if (typeof list === 'string') try { list = JSON.parse(list); } catch {} if (!Array.isArray(list)) throw new Error('items has to be a list.');
    const is = (s) => (/^(done|completed?|finished)$/i.test(s) ? 'done' : /^(doing|in[_ -]?progress|current)$/i.test(s) ? 'doing' : 'todo'), to = c.parent || c;
    to.todos = list.map((x) => (typeof x === 'string' ? { text: x, status: 'todo' } : { text: String(x?.text ?? x?.content ?? ''), status: is(String(x?.status)) })).filter((x) => x.text).slice(0, 20).map((x) => ({ ...x, text: x.text.slice(0, 160) }));
    doing(c, to.todos.find((x) => x.status === 'doing')?.text || 'Thinking'); const left = to.todos.filter((x) => x.status !== 'done').length; return { text: left ? `Saved. ${left} left to do.` : 'Saved. All done.' };
  },
  async ask_person(c, a) {
    if (!a.question) throw new Error('question is required.'); let o = a.options; if (typeof o === 'string') try { o = JSON.parse(o); } catch { o = [o]; } o = (Array.isArray(o) ? o : []).map((x) => String(x?.label ?? x)).filter(Boolean).slice(0, 4);
    const item = put(c, { kind: 'tool', name: 'ask_person', text: a.question, state: 'asking' }); doing(c, 'Waiting for you');
    const r = await ask(c, { kind: 'question', item: item.i, title: a.question, options: o, note: o.length ? 'Pick one, or write your own answer below.' : 'Write your answer below.' });
    const said = r.note || r.text; if (!said) { touch(item, { state: 'refused' }); return { text: r.allow === 'stop' ? 'Stopped by the person.' : 'The person did not want to answer.', stop: true }; }
    touch(item, { state: 'done', result: said }); return { text: `The person answered: ${said}` };
  },
  agent: (c, a, at) => { if (c.parent) throw new Error('A helper cannot start another one.'); return helper(c, a, at); },
  async web_search(c, a, { signal }) {
    if (!a.query?.trim()) throw new Error('query is required.');
    const item = put(c, { kind: 'tool', name: 'web_search', text: label('web_search', a), state: 'running', internet: true });
    const no = await permit(c, decide(mode(c), 'web_search', { ...a, known: settings.sites?.includes('search') }, [], c.cfg), item, { kind: 'internet', title: 'Search the web for this?', command: a.query, always: 'Always Allow Searches', note: 'These words are sent to DuckDuckGo.' }, () => site('search')); if (no) return no;
    doing(c, item.text); return got(c, item, () => find(a.query, signal), signal);
  },
  async web_fetch(c, a, { signal }) {
    const url = checkUrl(String(a.url || '')), item = put(c, { kind: 'tool', name: 'web_fetch', text: label('web_fetch', { url: url.href }), state: 'running', internet: true });
    const no = await permit(c, decide(mode(c), 'web_fetch', { url: url.href, known: settings.sites?.includes(url.hostname) }, [], c.cfg), item, { kind: 'internet', title: 'Open this page?', command: url.href, always: `Always Allow ${url.hostname}`, note: 'The whole address is sent to that site.' }, () => site(url.hostname)); if (no) return no;
    doing(c, `Reading ${url.hostname}`); return got(c, item, () => page(url.href, signal, room(c)), signal);
  },
  background(c, a) {
    const item = put(c, { kind: 'tool', name: 'background', text: label('background', a), state: 'running' }), id = c.id;
    try { if (a.stop) { const t = stopTask(id, a.id); touch(item, { state: 'done', result: `Stopped: ${t.command}` }); return { text: `Stopped ${a.id}.` }; } const out = outputOf(id, a.id, room(c, 4000)); touch(item, { state: 'done', result: out }); return { text: out }; }
    catch (e) { touch(item, { state: 'failed', result: e.message }); return { text: `Error: ${e.message}` }; }
  },
  async start(c, cmd, item, options) {
    const t = startTask(c.id, c.folder, tmpOf(c), cmd, options, (x) => { if (item.state === 'done') touch(item, { result: `It ended with code ${x.code}.\n${clip(x.out.trim(), 4000)}` }); });
    // A program with a window takes a moment to fail, so it is watched a little longer.
    for (let i = 0; i < (options.window ? 15 : 8) && t.state === 'running'; i++) await new Promise((r) => setTimeout(r, 200)); const out = outputOf(c.id, t.id);
    if (options.window) {
      const open = t.state === 'running'; touch(item, { state: open || t.code === 0 ? 'done' : 'failed', result: open ? `Its window is open.\n${out}` : out });
      return { text: open ? `Its window is open now, as ${t.id}. The person can see it and you cannot. Do not start it again. Tell them in a sentence what to try, and wait for what they say. ${out}` : `It ran with a window and is not open any more. ${out}` };
    }
    touch(item, { state: t.state === 'running' || t.code === 0 ? 'done' : 'failed', result: `Runs in the background as ${t.id}.\n${out}` }); return { text: `Started as ${t.id}. ${out}` };
  },
  async skill(c, a) {
    const all = skills(c.folder), s = all.find((x) => x.name === a.name); if (!s) throw new Error(`There is no skill ${a.name}. There are: ${all.map((x) => x.name).join(', ')}.`);
    const others = a.file ? [] : skillFile(s), text = a.file ? skillFile(s, a.file) : s.body + (others.length ? `\n\n[Other files of this skill, for the file argument: ${others.join(', ')}]` : '');
    put(c, { kind: 'tool', name: 'skill', text: label('skill', a), state: 'done', result: clip(text, 8000) }); return { text: clip(text, room(c, 12000)) };
  },
  async mcp(c, a, { signal }) {
    const s = c.cfg.servers.find((x) => x.name === a.server); if (!s) throw new Error(`There is no server ${a.server}. There are: ${c.cfg.servers.map((x) => x.name).join(', ') || 'none'}.`);
    if (!a.tool) { const x = await connect(s, c.folder); put(c, { kind: 'tool', name: 'mcp', text: label('mcp', a), state: 'done', result: x.tools.map((t) => t.name).join('\n') }); return { text: clip(x.tools.map((t) => `${t.name}: ${clip(String(t.description || ''), 400)}\n${JSON.stringify(t.inputSchema?.properties || {})}${t.inputSchema?.required?.length ? ` needs ${t.inputSchema.required.join(', ')}` : ''}`).join('\n\n'), room(c)) }; }
    let args = a.arguments; if (typeof args === 'string') try { args = JSON.parse(args); } catch { throw new Error('arguments was not valid JSON.'); }
    const key = `mcp__${s.name}__${a.tool}`, item = put(c, { kind: 'tool', name: 'mcp', text: label('mcp', a), state: 'running' });
    const no = await permit(c, mode(c) === 'plan' && !settings.sites?.includes(key) ? 'planning' : decide(mode(c), 'mcp', { ...a, known: settings.sites?.includes(key) }, [], c.cfg), item, { kind: 'mcp', title: `Let it use ${a.tool} of ${s.name}?`, command: clip(JSON.stringify(args || {}, null, 1), 3000), always: 'Always Allow This Tool', note: 'This tool runs outside the sandbox, with your own rights.' }, () => site(key)); if (no) return no;
    doing(c, item.text); return got(c, item, async () => clip(await callMcp(s, c.folder, a.tool, args, signal), room(c)), signal);
  },
};
const site = (s) => saveSettings({ sites: [...new Set([...(settings.sites || []), s])].slice(-200) });
async function got(c, item, work, signal) {
  try { const out = await work(); touch(item, { state: 'done', result: clip(out, 8000) }); return { text: out }; }
  catch (e) { touch(item, { state: signal.aborted ? 'stopped' : 'failed', result: e.message }); if (signal.aborted) throw e; return { text: `Error: ${e.message}` }; }
}
