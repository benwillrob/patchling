import { suspicious } from '../tools.js';
import { matches } from './custom.js';

// What the model may do by itself. Every command runs in the sandbox whatever is decided here: it can only write in the
// project folder, cannot read the rest of the home folder, and has no internet unless the person allowed it that time.
export const INSTALLS = 'Installing packages', WINDOWS = 'Opening windows'; // what the person can allow for a whole project, besides single commands
export const MODES = ['ask', 'edits', 'plan', 'auto'];
const LOOKING = /^(?:ls|pwd|cat|head|tail|wc|file|du|tree|stat|git (?:status|diff|log|show|blame|branch --show-current|ls-files|rev-parse))(?:\s+(?:[\w./@:=~^,+%*-]+|'[^'\n]*'))*$/;
// Commands that only look are run with no right to write anything, so a mistake here cannot change a file either.
export const onlyLooks = (cmd) => cmd.split(/\s*(?:&&|\|)\s*/).every((c) => LOOKING.test(c.trim()) && !/\s--(?:output|ext-diff|textconv)\b/.test(c)) && !/\|\||[;<>`$\n\\]/.test(cmd);

// `rules` are the ones from settings files: what they forbid always counts, whatever else is allowed.
export function decide(mode, name, a, allowed = [], rules = { deny: [], ask: [], allow: [] }) {
  if (rules.deny.some((r) => matches(r, name, a))) return 'denied';
  const say = usual(mode, name, a, allowed); if (say === 'planning') return say;
  if (rules.ask.some((r) => matches(r, name, a))) return 'ask'; // the person wrote this one themselves
  // Working alone nobody is asked. The sandbox still holds every command, and undo brings files back. Throwing changes
  // away with git needs the right to write git's own files; deleting branches does not get it, because undo cannot help there.
  if (mode === 'auto' && say === 'ask') return name === 'run' && !a.internet && !a.window && PUTS_BACK.test(String(a.command || '').trim()) ? 'trusted' : 'yes';
  // In the other modes a rule can never give a command the internet: that is asked every time.
  return say === 'ask' && !(name === 'run' && (a.internet || a.window || suspicious(a.command) || drastic(String(a.command || '')))) && rules.allow.some((r) => matches(r, name, a, true)) ? (name === 'run' ? 'trusted' : 'yes') : say;
}
const PUTS_BACK = /^git\s+(?:reset|checkout|restore|clean)\b[^;&|<>`$\n]*$/;
// What cannot be undone, or throws away a lot, is asked about even when that command was allowed by a rule.
// Folders that are made again by an install or a build are no loss.
const REMADE = /(^|&&\s*)rm\s+-rf?\s+(?:(?:\.\/)?(?:node_modules|\.venv|dist|build|__pycache__|\.next|\.pytest_cache|target)\/?(?:\s+|$))+(?=$|&&)/g;
export const drastic = (whole) => { const cmd = whole.replace(REMADE, '$1'); return /(^|[\s;&|(])(rm\s+(-\w*[rf]|--(force|recursive))|git\s+(reset\s+--hard|clean|checkout\s+(--\s|\.)|restore|push|branch\s+-D|stash\s+(drop|clear))|sudo|dd|mkfs\w*|shred|truncate|find\s[^|;&]*-delete|xargs\s+rm)\b/.test(` ${cmd}`) || /(^|[\s;&|(])(find\s[^|;&]*-delete|git\s+checkout\s+(--\s|\.))/.test(` ${cmd}`); };
function usual(mode, name, a, allowed) {
  if (['edit_file', 'write_file'].includes(name)) return mode === 'plan' ? 'planning' : mode === 'ask' ? 'ask' : 'yes';
  if (['web_fetch', 'web_search', 'mcp'].includes(name)) return a.known ? 'yes' : 'ask'; // these leave this Mac
  if (name === 'computer') return mode === 'plan' ? 'planning' : a.known ? 'yes' : 'ask';
  if (name === 'browser') return mode === 'plan' && !['open', 'look', 'scroll', 'wait', 'close'].includes(a.do) ? 'planning' : 'yes'; // the sandbox holds it: no internet, no files
  if (name !== 'run') return 'yes';
  const cmd = String(a.command || '').trim();
  if (mode === 'plan' && (a.internet || a.window)) return 'planning';
  if (a.window) return allowed.includes(WINDOWS) && !suspicious(cmd) && !drastic(cmd) ? 'yes' : 'ask';
  if (a.internet) return a.install === true && allowed.includes(INSTALLS) && !suspicious(cmd) ? 'yes' : 'ask'; // anything else that goes online is asked every time
  if (onlyLooks(cmd)) return 'look';
  if (mode === 'plan') return 'planning';
  if (suspicious(cmd)) return 'ask';
  if (allowed.includes(cmd)) return 'trusted';
  if (drastic(cmd)) return 'ask';
  return ['auto', 'trial'].includes(mode) ? 'yes' : 'ask'; // while a model is tested nobody can answer, and it gets nothing beyond the sandbox
}
