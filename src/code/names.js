import path from 'node:path';

// Models learned to code with the tools of other apps, and use those names out of habit. They are understood here, so no step is lost.
export const SHELL = /^(?:bash|sh|shell|zsh|terminal|exec|execute|cmd|command|run_?command|run_?shell(?:_?command)?|execute_?(?:command|bash|shell)|run_?(?:in_?)?terminal(?:_?(?:cmd|command))?)$/i;
const ALSO = [['run', SHELL], ['read_file', /^(?:read|cat|view|view_?file|open_?file|read_?text_?file|get_?file(?:_?contents?)?)$/i], ['write_file', /^(?:write|create|create_?file|save_?file|write_?to_?file|new_?file)$/i],
  ['edit_file', /^(?:edit|replace|str_?replace|string_?replace|search_?replace|search_?and_?replace|replace_?in_?file|replace_?string_?in_?file|modify_?file|update_?file)$/i], ['list_files', /^(?:ls|list|list_?dir|list_?directory|glob|find_?files|file_?search)$/i],
  ['search', /^(?:grep|rg|ripgrep|grep_?search|search_?files|search_?code|code_?search|search_?file_?contents?|codebase_?search)$/i], ['web_search', /^(?:google|search_?web|internet_?search|google_?web_?search|websearch)$/i], ['web_fetch', /^(?:webfetch|fetch|fetch_?url|read_?url|fetch_?webpage)$/i],
  ['todo', /^(?:todo_?write|write_?todos?|todos|update_?plan|manage_?todo_?list)$/i], ['agent', /^(?:task|sub_?agent|spawn_?agent)$/i], ['ask_person', /^(?:ask|ask_?user|ask_?user_?question|ask_?followup_?question)$/i], ['git', /^git[_-]?(?:tool|command|commit|push|pull|status|diff|log|merge)$/i], ['see', /^(?:view_?image|look|look_?at|analy[sz]e_?image)$/i], ['browser', /^(?:browser_?use|browser_?action|open_?browser|(?:browser|playwright|puppeteer)_\w+)$/i]];
const INPUTS = { path: ['file_path', 'filepath', 'filename', 'file', 'absolute_path', 'target_file', 'relative_path', 'directory', 'dir_path', 'dir'], old_text: ['old_string', 'old_str', 'old', 'search', 'find'], new_text: ['new_string', 'new_str', 'new', 'replace', 'replacement'], content: ['contents', 'file_text', 'text', 'code_edit'], start_line: ['offset', 'start', 'line_start'], pattern: ['query', 'regex', 'regexp', 'search'], query: ['q', 'search_term', 'text'], url: ['uri', 'link', 'address'],
  task: ['prompt', 'description'], question: ['prompt', 'text', 'message'], items: ['todos', 'plan', 'steps'], picture: ['path', 'image', 'image_path', 'file_path', 'url'], command: ['cmd', 'script', 'commands'] };
const ACTS = { open: /navigate|goto|open|launch|visit|url/i, click: /click|tap|press_?button|check|hover/i, type: /type|fill|input|select/i, key: /key|press/i, scroll: /scroll/i, wait: /wait/i, close: /close/i, look: /snapshot|screenshot|look|view|read|console|content/i };
const actOf = (s) => Object.keys(ACTS).find((k) => ACTS[k].test(s || ''));

export function realName(name, have) {
  const n = String(name || '').replace(/^(?:functions?|container|tools?|default_api)[.:/]/i, ''); if (have(n)) return n; return ALSO.find(([to, re]) => re.test(n) && have(to))?.[0] || name;
}
// Turns the call into one this app knows. `takes` has the inputs of each tool.
export function translate(name, a, takes, folder) {
  const to = realName(name, (n) => takes.has(n)), known = takes.get(to); if (!known || !a || typeof a !== 'object' || Array.isArray(a)) return { name: to, a }; const out = { ...a };
  if (to === 'browser') {
    const was = String(out.do ?? out.action ?? ''), act = known.do.enum.includes(was) ? was : actOf(was) || (to !== name ? actOf(String(name).replace(/^(?:open_?browser)$/i, 'open').replace(/^[a-z]+_/i, '')) : '') || (out.url ? 'open' : ''); if (act) out.do = act; delete out.action;
    out.text ??= act === 'open' ? out.url ?? out.page ?? out.path : out.value ?? out.key ?? out.label ?? out.direction ?? out.element ?? out.selector; if (out.number === undefined) { const i = out.index ?? out.ref ?? out.element_id; if (/^\d+$/.test(String(i))) out.number = +i; } if (typeof out.number === 'string' && /^\d+$/.test(out.number)) out.number = +out.number;
  } else for (const [key, others] of Object.entries(INPUTS)) if (key in known && out[key] === undefined) { const k = others.find((x) => !(x in known) && out[x] !== undefined && typeof out[x] !== 'object') ?? (key === 'items' ? others.find((x) => out[x] !== undefined) : undefined); if (k) { out[key] = out[k]; delete out[k]; } }
  if (to === 'read_file' && out.start_line !== undefined) out.start_line = Math.max(1, parseInt(out.start_line, 10) || 1);
  // A whole path into the project is meant as one from its folder.
  for (const k of ['path', 'picture']) if (k in known && typeof out[k] === 'string' && (out[k] === folder || out[k].startsWith(folder + path.sep))) out[k] = path.relative(folder, out[k]) || '.';
  return { name: to, a: to === name ? out : Object.fromEntries(Object.entries(out).filter(([k]) => k in known)) };
}
