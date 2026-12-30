import fs from 'node:fs';
import path from 'node:path';
import { exec } from '../exec.js';
import { HOME, settings, saveSettings, modelPath } from '../config.js';
import { runIn } from '../sandbox.js';
import { overview } from '../compat.js';
import { stats } from '../model.js';
import { clip } from '../tools.js';
import { budget } from './room.js';
import { inspect, isRemote, join, leave } from '../remote.js';
import { block, online, state } from './policy.js';
import { forget } from '../setup.js';
import { agents, commands, fill, instructions, memoryFile, noted, skills } from './extras.js';
import { closeAll, connect } from './mcp.js';
import { CUSTOM, custom, editCustom, trust } from './custom.js';
import { write, remember } from './edits.js';
import { listFiles, person } from './project.js';
import { snap } from './snap.js';
import { map } from './map.js';
import { stopTask, tasksOf } from './tasks.js';
import { changeText } from '../rewrite.js';
import * as P from './gitpanel.js';
import { logout, who } from './hub.js';
import * as C from './chat.js';

// What a person can type: /commands, "# something to remember" and "! a command to run".
const note = (c, text) => { C.put(c, { kind: 'note', text }); };
const usesGit = async (c) => (await exec('git', ['rev-parse', '--verify', 'HEAD'], { cwd: c.folder })).code === 0;
const INIT = 'Look around this project and write a file AGENTS.md in its main folder, for assistants that work on it later. At most 40 lines: what the project is, how to run and test it, how the folders are laid out, and habits in the code that are worth keeping. Only write what you saw in the files. If AGENTS.md is already there, read it and improve it.';
const REVIEW = (what, look) => `Review ${what || 'the changes that are not committed yet; if there are none, the last commit'}. Use git diff, git log and git show to see them, and read the code around them. ${look} For each real problem give the file and line, what goes wrong and when, and how to fix it. Leave out matters of taste. If you find nothing, say so. Do not change any files.`;
const act = (c, b) => P.act({ folder: c.folder, ...b }).then((r) => note(c, [r.text, r.link].filter(Boolean).join('\n')));
const LETIT = { commit: 'Commit the changes that are not committed yet. Look at them first with git, do: diff. Then commit them with a short message that says what changed and why, in the style of the messages in git, do: log. Do not change any files.', pr: 'Open a pull request for this branch. Look at what is on it with git, do: diff with the main branch as text, and do: log. If changes are not committed yet, commit them first. If this is the main branch, make a branch for the work first. Then open it with a clear title, and a body that says what changed, why, and how it was tested. Only say it was tested if it was.' };
const table = (rows) => rows.map(([a, b]) => `${a}  ${b}`).join('\n');

export const BUILT = {
  help: { any: true, note: 'Show all commands', run: (c) => note(c, `${list(c).map((x) => `${x.name}  ${x.note}`).join('\n')}\n\n@file points at a file. "# text" remembers something for this project. "! command" runs a command yourself.`) },
  clear: { note: 'Start over with an empty chat in this folder', run: (c) => ({ id: C.create(c.folder, c.mode).id }) },
  compact: { note: 'Shorten the chat to its main points, to make room', hint: '[what to keep]', work: (c, a) => C.shorten(c, true, a) },
  undo: { note: 'Undo the file changes of the last question', run: (c) => C.undo(c.id) },
  rewind: { note: 'Go back to before your last message, files and chat', run: (c) => { const at = c.items.findLastIndex((i) => i.kind === 'user'); if (at < 0) throw new Error('There is nothing to go back to.'); const r = C.rewind(c.id, at); return { draft: r.text }; } },
  fork: { note: 'Make a copy of this chat to try something else', run: (c) => ({ id: C.fork(c.id).id }) },
  rename: { any: true, note: 'Give this chat another name', hint: '<name>', run: (c, a) => { if (!a) throw new Error('Write the new name after /rename.'); C.rename(c.id, a); } },
  export: { any: true, note: 'Save this chat as a text file in the project', run: (c) => { const f = `chat-${c.id}.md`; fs.writeFileSync(path.join(c.folder, f), asText(c)); note(c, `Saved as ${f}.`); } },
  plan: { any: true, note: 'Only look around and make a plan first', hint: '[task]', run: (c, a) => { C.setMode(c.id, 'plan'); if (a) return C.send(c.id, a); note(c, 'Planning only. Say what you want planned.'); } },
  init: { note: 'Write an AGENTS.md that explains this project', title: 'Write AGENTS.md', prompt: () => INIT },
  review: { note: 'Look for bugs in the changes so far', hint: '[what]', prompt: (c, a) => REVIEW(a, 'Look for bugs: wrong conditions, cases that are forgotten, broken callers, errors that are swallowed.') },
  'security-review': { note: 'Look for security problems in the changes so far', hint: '[what]', prompt: (c, a) => REVIEW(a, 'Look only for security problems: input that ends up in commands, queries, paths or pages, missing checks of who may do what, secrets in the code.') },
  diff: { any: true, note: 'Show all changes that are not committed yet', run: async (c) => {
    if (!(await usesGit(c))) throw new Error('This folder has no commits to compare with.');
    const names = (await exec('git', ['diff', 'HEAD', '--name-only', '-z', '--no-ext-diff'], { cwd: c.folder })).stdout.split('\0').filter(Boolean), fresh = (await exec('git', ['ls-files', '-o', '-z', '--exclude-standard'], { cwd: c.folder })).stdout.split('\0').filter(Boolean);
    if (!names.length && !fresh.length) return note(c, 'Everything is committed.');
    for (const f of [...names, ...fresh].slice(0, 20)) { const old = fresh.includes(f) ? '' : (await exec('git', ['show', `HEAD:${f}`], { cwd: c.folder })).stdout; let now = ''; try { now = fs.readFileSync(path.join(c.folder, f), 'utf8'); } catch {} if (/\0/.test(old + now)) { note(c, `${f} is not text.`); continue; } C.put(c, { kind: 'change', file: f, text: clip(changeText(f, 1, old, now), 20000), added: fresh.includes(f), state: 'done' }); }
  } },
  git: { any: true, note: 'Show the branch and what is not committed or pushed', run: async (c) => { const s = await P.overview(c.folder); if (!s.uses) return note(c, 'This folder does not use git yet. Type /github create <name> to put it on GitHub.'); note(c, [`${s.branch || 'No branch'}${s.remote ? `, connected to ${s.remote.repo || s.remote.url}` : ', not connected to a repository online'}`, s.busyWith && `A ${s.busyWith} is under way. /merge stop calls a merge off.`, `${s.ahead} to push, ${s.behind} to pull`, ...s.files.slice(0, 40).map((f) => `${f.kind}  ${f.path}`), !s.files.length && 'Everything is committed.', `Branches: ${s.here.join(', ')}`].filter(Boolean).join('\n')); } },
  commit: { note: 'Commit all changes. Without a message, it writes one', hint: '[message]', title: 'Commit', work: (c, a) => (a ? act(c, { do: 'commit', text: a }) : C.turn(c, LETIT.commit)) },
  branch: { note: 'Switch to a branch, or make a new one', hint: '<name>', run: (c, a) => act(c, { do: 'branch', text: a }) },
  merge: { note: 'Merge a branch into this one', hint: '<branch>, or stop', run: (c, a) => act(c, a === 'stop' ? { do: 'abort' } : { do: 'merge', text: a }) },
  pull: { note: 'Get the newest commits', run: (c) => act(c, { do: 'pull' }) },
  push: { note: 'Push this branch', run: (c) => act(c, { do: 'push' }) },
  pr: { note: 'Open a pull request. Without a title, it writes one', hint: '[title]', title: 'Open a pull request', prompt: (c, a) => (a ? `${LETIT.pr}\nUse this title: ${a}` : LETIT.pr) },
  github: { any: true, note: 'Sign in to GitHub, put this project in a new private repository, or connect it to one', hint: '[login | logout | connect <owner/name> | create <name>]', run: async (c, a) => {
    const [what, arg = ''] = a.split(/\s+/);
    if (!what) { const w = await who('github.com', true); return note(c, w.user ? `Signed in to GitHub as ${w.user}.` : w.problem || (online() ? 'Not signed in. Type /github login.' : 'The internet is blocked.')); }
    if (what === 'login') { const l = await P.login(arg); return note(c, l.code ? `Open ${l.url} and type this code: ${l.code}\nThen type /github to see whether it worked.` : l.error || 'Signed in.'); }
    if (what === 'logout') { await logout(arg || undefined); return note(c, 'Signed out. Patchling uses the same sign-in, so it is signed out too.'); }
    if (['connect', 'create'].includes(what) && arg) return note(c, (await P.link({ folder: c.folder, ...(what === 'create' ? { create: arg, push: true } : { url: arg }) })).text);
    throw new Error('Write /github, /github login, /github logout, /github connect <owner/name>, or /github create <name>.');
  } },
  map: { any: true, note: 'Show the most used code of this project', run: async (c) => note(c, map(c.folder, await listFiles(c.folder), { max: 4000 }) || 'There is no code here yet.') },
  memory: { any: true, note: 'Show the instructions it always reads', run: (c) => { const all = instructions(c.folder); note(c, all.length ? all.map((x) => `${x.file} (${x.from})\n${clip(x.text, 1500)}`).join('\n\n') : `There are none yet. Type "# something to remember", or put them in ${memoryFile(c.folder)}. ${path.join(HOME, 'AGENTS.md')} is read in every project.`); } },
  context: { any: true, note: 'Show how full the chat is', run: (c) => { const limit = budget(modelPath()), of = (role) => Math.round(c.messages.filter((m) => m.role === role).reduce((n, m) => n + JSON.stringify(m).length, 0) / 3.6); note(c, `${Math.round(((c.used || 0) / limit) * 100)}% full: ${c.used || 0} of ${limit} tokens.\nAbout ${of('user')} are your messages and the project, ${of('assistant')} its answers, ${of('tool')} what it looked at, and the rest its rules and tools.`); } },
  usage: { any: true, note: 'Show the time and words this chat took', run: (c) => note(c, `${c.spent || 0} tokens written in this chat, at ${stats.tokensPerSecond || 'an unknown number of'} tokens per second. ${isRemote(modelPath()) ? `It runs on ${settings.server.url}.` : `Cost: nothing, it all runs on this Mac.\nThe model uses ${(stats.memoryGB || 0).toFixed(1)} GB of the ${settings.memoryCapGB} GB it may use.`}`) },
  model: { note: 'Show the models, or use another one', hint: '[name]', run: async (c, a) => {
    const all = (await overview({ limitGB: settings.memoryCapGB })).models.filter((m) => ['good', 'slow'].includes(m.fit)); if (!a) return note(c, all.map((m) => `${m.id === modelPath() ? '✓' : ' '} ${m.name}  ${m.reason}`).join('\n') || 'No model fits your memory limit.');
    const hit = all.filter((m) => m.name.toLowerCase().includes(a.toLowerCase())); if (hit.length !== 1) throw new Error(hit.length ? `More than one fits: ${hit.map((m) => m.name).join(', ')}.` : `No model that fits is called ${a}.`); saveSettings({ model: hit[0].id, modelName: hit[0].name }); note(c, `Now using ${hit[0].name}.`);
  } },
  setup: { note: 'Try out the model again, to find out how it works best', run: async (c) => {
    const id = modelPath(); if (isRemote(id)) throw new Error('A model on a server is tried out when you add the server.'); if (!id) throw new Error('No model is chosen. Pick one in Models.'); forget(id); note(c, 'It will be tried out before your next message.');
  } },
  server: { note: 'Use a model on your team\'s own server', hint: '[<address> <key> [model] | off]', run: async (c, a) => {
    const now = isRemote(modelPath()), [url, key = '', want = ''] = a.split(/\s+/);
    if (!a) return note(c, now ? `Using ${settings.modelName} on ${settings.server.url}. Type /server off to use a model on this Mac again.` : 'No team server is in use. Add one with /server <address> <key>.');
    if (a === 'off') { leave(); return note(c, 'The team server and its key are forgotten. Chats use the model on this Mac again.'); }
    const s = await join(url, key === '-' ? '' : key, want);
    note(c, `Now using ${s.name} on ${s.url}. It can use tools${s.sees ? ' and see pictures' : ', but not see pictures'}, and a chat can be ${s.context} tokens long. From now on, what the model reads of your projects is sent to that server.`);
  } },
  internet: { any: true, note: 'Block or allow internet access', hint: '[off | on]', run: (c, a) => { if (a && !['on', 'off'].includes(a)) throw new Error('Write /internet off or /internet on.'); if (a) block(a === 'off'); const s = state(); note(c, s.problem || (s.blocked ? `The internet is blocked${s.locked ? ' by your company' : ''}: no web pages, installs, MCP servers or other apps. The team server still works.` : 'The internet is allowed.')); } },
  style: { any: true, note: 'How it answers: normal, short or explain', hint: '<style>', run: (c, a) => { if (!['normal', 'short', 'explain'].includes(a)) throw new Error('Pick one of: normal, short, explain.'); saveSettings({ style: a }); note(c, 'New chats use this style.'); } },
  loop: { any: true, note: 'Send a message again and again', hint: '<5m> <message>, or stop', run: (c, a) => {
    if (a === 'stop') { c.live.loop = null; return note(c, 'The loop is off.'); } const m = a.match(/^(\d+)\s*(s|m|h)\s+([^]+)$/); if (!m) throw new Error('Write it like this: /loop 10m check if the tests still pass');
    const every = +m[1] * { s: 1e3, m: 6e4, h: 36e5 }[m[2]]; if (every < 3e4) throw new Error('At least 30 seconds.'); if (/^\/loop\b/.test(m[3])) throw new Error('A loop cannot start a loop.'); c.live.loop = { every, text: m[3].trim(), next: Date.now() }; note(c, `Every ${m[1]}${m[2]}, as long as Patchling Code is open: ${m[3].trim()}\nType /loop stop to end it.`);
  } },
  tasks: { any: true, note: 'Show or stop commands in the background', hint: '[stop <id>]', run: (c, a) => { const id = a.match(/^stop\s+(\w+)$/)?.[1]; if (id) { stopTask(c.id, id); return note(c, `Stopped ${id}.`); } note(c, table(tasksOf(c.id).map((t) => [t.id, `${t.state}  ${t.command}`])) || 'Nothing runs in the background.'); } },
  skills: { any: true, note: 'Show the skills', run: (c) => note(c, table(skills(c.folder).map((x) => [x.name, x.note.slice(0, 160)])) || 'There are none. Put them in .claude/skills/<name>/SKILL.md.') },
  agents: { any: true, note: 'Show the special helpers', run: (c) => note(c, table(agents(c.folder).map((x) => [x.name, x.note.slice(0, 160)])) || 'There are none. Put them in .claude/agents/<name>.md.') },
  hooks: { any: true, note: 'Show the hooks', run: (c) => note(c, table(custom(c.folder).hooks.map((h) => [`${h.event}${h.matcher ? ` (${h.matcher})` : ''}`, h.command])) || `There are none that may run. Put them in .claude/settings.json, or in ${CUSTOM} for every project.`) },
  mcp: { any: true, note: 'Show, add or remove MCP servers', hint: '[add <name> <command or address> | remove <name>]', run: async (c, a) => {
    const add = a.match(/^add\s+([\w.-]+)\s+(?:--\s+)?([^]+)$/), gone = a.match(/^remove\s+([\w.-]+)$/)?.[1];
    if (add) { const words = [...add[2].matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]); editCustom((x) => { x.mcpServers = { ...x.mcpServers, [add[1]]: /^https?:/.test(words[0]) ? { type: 'http', url: words[0] } : { command: words[0], args: words.slice(1) } }; }); }
    else if (gone) { editCustom((x) => { if (!x.mcpServers?.[gone]) throw new Error(`You have no server ${gone}. Those of a project are in its .mcp.json.`); delete x.mcpServers[gone]; }); closeAll(); return note(c, `Removed ${gone}.`); } else if (a) throw new Error('Write /mcp, /mcp add <name> <command or address>, or /mcp remove <name>.');
    const all = custom(c.folder).servers; if (!all.length) return note(c, 'There are none. Add one with /mcp add <name> <command or address>, or put them in .mcp.json.');
    note(c, (await Promise.all(all.map((s) => connect(s, c.folder).then((x) => `✓ ${s.name}: ${x.tools.map((t) => t.name).join(', ')}`, (e) => `✗ ${s.name}: ${e.message}`)))).join('\n') + (add ? '\nNew chats can use it.' : ''));
  } },
  permissions: { any: true, note: 'Show what is always allowed or forbidden', hint: '[reset]', run: (c, a) => {
    if (a === 'reset') { const { [c.folder]: gone, ...rest } = settings.allowed || {}; saveSettings({ allowed: rest, sites: [] }); trust(c.folder, ''); return note(c, 'Everything you always allowed here is forgotten.'); } const x = custom(c.folder);
    note(c, [['Always allowed commands here', settings.allowed?.[c.folder] || []], ['Always allowed sites and tools', settings.sites || []], ['Rules: allow', x.allow], ['Rules: ask', x.ask], ['Rules: never', x.deny], ['What this project wants', x.wants.map((w) => `${x.trusted ? 'Allowed' : x.open ? 'Not asked yet' : 'Not allowed'}. ${w}`)]].filter(([, l]) => l.length).map(([t, l]) => `${t}:\n${l.map((r) => `  ${r}`).join('\n')}`).join('\n') || 'Nothing special: it asks as the mode says.');
  } },
  doctor: { any: true, note: 'Check that everything works', run: async (c) => {
    const v = async (cmd, args) => { const r = await exec(cmd, args, { timeout: 8000 }); return r.code === 0 ? `✓ ${cmd} ${r.stdout.trim().split('\n')[0].slice(0, 60)}` : `✗ ${cmd} is missing`; }, box = await runIn(c.folder, C.tmpOf(c), 'touch ../patchling-check 2>/dev/null && echo open || echo shut', { timeout: 8000 });
    note(c, [`✓ Node ${process.version}`, await v('git', ['--version']), isRemote(modelPath()) ? await inspect(settings.server.url, settings.server.key, settings.server.name).then((s) => `✓ Model ${s.name} on ${s.url}`, (e) => `✗ Team server: ${e.message}`) : modelPath() && fs.existsSync(modelPath()) ? `✓ Model ${path.basename(modelPath())}` : '✗ No model chosen. Pick one in Models.', box.out.trim() === 'shut' ? '✓ The sandbox keeps commands inside the project' : '✗ The sandbox does not work, so do not let it run commands', online() ? '✓ The internet is allowed' : '✓ The internet is blocked', `✓ Chats are kept in ${HOME}`].join('\n'));
  } },
};
// Built-in ones first, then those of the project and the person, then skills.
export const list = (c) => { const own = commands(c.folder), names = new Set(Object.keys(BUILT)); return [...Object.entries(BUILT).map(([n, x]) => ({ name: `/${n}`, note: x.note, hint: x.hint || '' })), ...[...own, ...skills(c.folder)].filter((x) => !names.has(x.name) && names.add(x.name)).map((x) => ({ name: `/${x.name}`, note: x.note.slice(0, 120), hint: x['argument-hint'] || '' }))]; };
export function find(c, name) {
  if (Object.hasOwn(BUILT, name)) return BUILT[name];
  const own = commands(c.folder).find((x) => x.name === name) || skills(c.folder).find((x) => x.name === name); if (!own) return null;
  // Commands inside the text may only look, so using one never changes anything by itself.
  return { prompt: (_, a) => fill(own.body, a, async (cmd) => (await runIn(c.folder, C.tmpOf(c), cmd, { timeout: 20000, write: false, signal: c.live.abort?.signal })).out) };
}
export { remembered as note };
function remembered(c, text) {
  const p = noted(c.folder, text); C.put(c, { kind: 'user', text: `# ${text}` }); const turn = c.items.length - 1; write(p); remember(c.steps, turn, p);
  C.put(c, { kind: 'change', name: 'write_file', file: p.rel, text: changeText(p.rel, 1, p.before || '', p.after), added: p.before === null, state: 'done', turn }); if (c.messages.length) C.say2(c, `[The person wants you to remember this: ${text}]`); if (!c.title) c.title = text.slice(0, 72); C.save(c);
}
// A command the person typed themselves. It may use the internet, but stays in the sandbox like all others.
export function shell(c, cmd) {
  C.put(c, { kind: 'user', text: `! ${cmd}` }); const turn = c.items.length - 1, item = C.put(c, { kind: 'tool', name: 'run', text: `$ ${cmd}`, state: 'running' }); if (!c.title) c.title = `! ${cmd}`.slice(0, 72);
  C.begin(c, async () => {
    const files = await listFiles(c.folder), from = await snap(c.folder, files), r = await runIn(c.folder, C.tmpOf(c), cmd, { timeout: 600000, network: true, git: true, extra: await person(c.folder), signal: c.live.abort.signal }), did = await C.keep(c, from, turn, files);
    C.touch(item, { state: r.aborted ? 'stopped' : r.code === 0 ? 'done' : 'failed', result: (clip(r.out.trim(), 8000) || `It ended with code ${r.code}.`) + did }); C.say2(c, `[The person ran this command themselves]\n$ ${cmd}\nexit code ${r.code}\n${clip(r.out.trim(), 3000)}${did}`);
  });
}
export function asText(c) {
  return `# ${c.title || 'Chat'}\n\n${c.items.filter((i) => ['user', 'say', 'change', 'tool'].includes(i.kind) && i.text).map((i) => (i.kind === 'user' ? `**You:** ${i.text}` : i.kind === 'say' ? i.text : i.kind === 'change' ? `\`\`\`diff\n${i.text}\n\`\`\`${i.undone ? '\n(undone)' : ''}` : `> ${i.text.split('\n')[0]}${i.state === 'failed' ? ' (failed)' : ''}`)).join('\n\n')}\n`;
}
