import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { HOME, settings, saveSettings, readJSON, writeJSON } from '../config.js';
import { clip } from '../tools.js';

// Permission rules, hooks and MCP servers, in the form Claude Code uses: a project's own in .claude/settings.json and
// .mcp.json, and the person's own for all projects in custom.json. A project may come from a stranger, so what it wants
// to run or allow counts only after the person agreed to exactly that. What it forbids always counts.
export const CUSTOM = path.join(HOME, 'custom.json');
const json = (repo, rel) => { try { const f = fs.realpathSync(path.join(repo, rel)); return f.startsWith(fs.realpathSync(repo) + path.sep) ? readJSON(f, {}) || {} : {}; } catch { return {}; } };
const list = (x) => (Array.isArray(x) ? x.filter((r) => typeof r === 'string') : []);
export const added = { servers: () => [] }; // tools the person switched on under Accessories, see accessories.js
export const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'SubagentStop', 'PreCompact', 'Notification'];
const hooksOf = (s) => EVENTS.flatMap((event) => (Array.isArray(s.hooks?.[event]) ? s.hooks[event] : []).flatMap((g) => (Array.isArray(g?.hooks) ? g.hooks : []).filter((h) => h?.type === 'command' && typeof h.command === 'string').map((h) => ({ event, matcher: String(g.matcher ?? ''), command: h.command, timeout: Math.min(120, +h.timeout || 60) }))));
const serversOf = (m, from) => Object.entries(m && typeof m === 'object' ? m : {}).filter(([n, s]) => /^[\w.-]{1,60}$/.test(n) && s && (typeof s.command === 'string' || typeof s.url === 'string')).map(([name, s]) => ({ ...s, name, from }));

export function custom(repo) {
  const own = readJSON(CUSTOM, {}) || {}, theirs = [json(repo, '.claude/settings.json'), json(repo, '.claude/settings.local.json')];
  const hooks = theirs.flatMap(hooksOf), servers = serversOf(json(repo, '.mcp.json').mcpServers, 'project'), allow = theirs.flatMap((s) => list(s.permissions?.allow));
  const wants = [...hooks.map((h) => `Hook, ${h.event}: ${h.command}`), ...servers.map((s) => `MCP server ${s.name}: ${s.url || [s.command, ...(s.args || [])].join(' ')}${s.env ? ` (sets ${Object.keys(s.env).join(', ')})` : ''}`), ...allow.map((r) => `Always allow: ${r}`)];
  const hash = wants.length ? crypto.createHash('sha256').update(JSON.stringify([hooks, servers, allow])).digest('hex') : '', said = settings.trusted?.[repo], ok = !!hash && said?.hash === hash && said.yes === true;
  const all = [own, ...theirs], from = (k) => all.flatMap((s) => list(s.permissions?.[k]));
  const servers_ = [...serversOf(own.mcpServers, 'you'), ...(ok ? servers : [])];
  return { deny: from('deny'), ask: from('ask'), allow: [...list(own.permissions?.allow), ...(ok ? allow : [])], hooks: [...hooksOf(own), ...(ok ? hooks : [])], servers: [...servers_, ...added.servers().filter((s) => !servers_.some((x) => x.name === s.name))], wants, hash, trusted: ok, open: !!hash && said?.hash !== hash };
}
export function trust(repo, hash, yes) { const { [repo]: gone, ...rest } = settings.trusted || {}; saveSettings({ trusted: hash ? { ...rest, [repo]: { hash, yes } } : rest }); }
export function editCustom(change) { const now = readJSON(CUSTOM, {}) || {}; change(now); writeJSON(CUSTOM, now); }

// ---- Permission rules, such as Bash(npm run test:*), Read(.env), Edit(src/**), WebFetch(domain:example.com), mcp__server

export const NAMES = { run: 'Bash', git: 'Bash', read_file: 'Read', show_code: 'Read', search: 'Grep', list_files: 'Glob', edit_file: 'Edit', write_file: 'Write', web_fetch: 'WebFetch', web_search: 'WebSearch', agent: 'Task', todo: 'TodoWrite', ask_person: 'AskUserQuestion', skill: 'Skill' };
export const nameOf = (name, a = {}) => (name === 'mcp' ? `mcp__${a.server}__${a.tool || ''}` : NAMES[name] || name);
const GROUPS = { Read: ['Read', 'Grep', 'Glob'], Edit: ['Edit', 'Write'], Write: ['Edit', 'Write'], MultiEdit: ['Edit', 'Write'], Agent: ['Task'] };
const plain = (s) => s.replace(/[.+^${}()|[\]\\"]/g, '\\$&');
// A path pattern as a regular expression for paths inside the project. A bare name counts in every folder.
export function glob(p) {
  p = p.replace(/^\.\//, ''); const fixed = p.startsWith('/') || p.includes('/'); p = p.replace(/^\/+/, '');
  const re = plain(p).replace(/\*\*\/|\*\*|\*|\?/g, (m) => ({ '**/': '(.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[m]);
  return `${fixed ? '' : '(.*/)?'}${re.replace(/\/$/, '')}(/.*)?`;
}
const command = (p) => new RegExp(`^${plain(p.replace(/:\*$/, ' *')).replace(/ \*$/, '( .*)?').replace(/\*/g, '.*')}$`, 's');
const pieces = (cmd) => cmd.split(/&&|\|\||[;|&\n]/).map((x) => x.trim().replace(/^(?:\w+=\S*\s+)+/, '')).filter(Boolean);
export function matches(rule, name, a, strict) {
  const m = rule.trim().match(/^([\w.-]+)(?:\((.*)\))?$/s); if (!m) return false;
  const [, tool, spec] = m, real = nameOf(name, a);
  if (tool.startsWith('mcp__')) return real === tool || real.startsWith(`${tool.replace(/__\*$/, '')}__`);
  if (!(GROUPS[tool] || [tool]).includes(real)) return false;
  if (!spec || spec === '*') return true;
  if (real === 'Bash') { const cmd = String(a.command || '').trim(), re = command(spec); return strict ? !/[`\n<>]|\$\(/.test(cmd) && pieces(cmd).every((c) => re.test(c)) : re.test(cmd) || pieces(cmd).some((c) => re.test(c)); }
  if (real === 'WebFetch') { let host = ''; try { host = new URL(a.url).hostname; } catch {} const d = spec.replace(/^domain:/, ''); return host === d || host.endsWith(`.${d.replace(/^\*\./, '')}`); }
  if (['Task', 'Skill'].includes(real)) return spec === (a.agent || a.name);
  if (spec.startsWith('~') || spec.startsWith('//')) return false; // outside the project, where nothing can be read anyway
  return new RegExp(`^${glob(spec)}$`).test(String(a.path || '').replace(/^\.\//, ''));
}
// Files the rules hide. The sandbox keeps commands away from them as well.
export const hidden = (rules) => rules.deny.map((r) => r.match(/^Read\((.+)\)$/)?.[1]).filter((p) => p && !p.startsWith('~') && !p.startsWith('//')).map(glob);

// ---- Hooks: commands that run by themselves at fixed moments

const fits = (matcher, name) => { if (!matcher || matcher === '*') return true; try { return new RegExp(`^(?:${matcher})$`).test(name); } catch { return matcher === name; } };
// `run` runs one command in the sandbox with this text as its input. Code 2 means no, with the reason in what it printed.
export async function hook(hooks, event, data, run, tool = '') {
  const out = { block: '', context: '', decision: '', ran: [] };
  for (const h of hooks.filter((x) => x.event === event && fits(x.matcher, tool))) {
    const r = await run(h.command, JSON.stringify({ hook_event_name: event, ...data }), h.timeout); if (r.aborted) return out;
    out.ran.push({ command: h.command, code: r.code, out: clip(r.out.trim(), 2000) });
    let j = null; try { j = JSON.parse(r.stdout.trim()); } catch {}
    const more = j?.hookSpecificOutput || {}, say = more.permissionDecision || (j?.decision === 'block' ? 'deny' : j?.decision === 'approve' ? 'allow' : '');
    if (r.code === 2 || say === 'deny' || j?.continue === false) out.block ||= clip((more.permissionDecisionReason || j?.reason || j?.stopReason || r.out).trim() || 'A hook said no.', 2000);
    else if (['ask', 'allow'].includes(say) && out.decision !== 'ask') out.decision = say;
    const add = more.additionalContext || (!j && r.code === 0 && ['SessionStart', 'UserPromptSubmit'].includes(event) ? r.stdout.trim() : ''); if (add) out.context += `${clip(String(add), 3000)}\n`;
  }
  return out;
}
export const expand = (s, env = process.env) => String(s).replace(/\$\{(\w+)(?::-([^}]*))?\}/g, (_, k, other) => env[k] ?? other ?? '');
export const home = os.homedir;
