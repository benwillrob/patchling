// What a project needs before it can run: which of its packages are not installed yet, and how to install them inside the
// project. The app looks this up itself, because a small model forgets to.
import fs from 'node:fs';
import path from 'node:path';
import { runIn, reachable } from '../sandbox.js';

const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const PATHS = () => (process.env.PATH || '').split(':').filter(Boolean), there = (tool) => PATHS().some((d) => fs.existsSync(path.join(d, tool)));
const VENV = "python3 -m venv .venv && echo '*' > .venv/.gitignore";
export const venv = (repo) => ['.venv', 'venv', 'env'].find((d) => fs.existsSync(path.join(repo, d, 'pyvenv.cfg'))) || '';
// Programs of the project's own packages come first, so "python3", "pytest" or "vite" is the one that was installed for it.
// The Python of python.org comes first, as in Terminal, because it can open windows. The tools of macOS come last: otherwise
// "python3" is Apple's old one while "pip" belongs to the one the person installed.
const LAST = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
export const ownPath = (repo) => { const all = reachable(process.env.PATH, [repo]).split(':'); return { PATH: [path.join(repo, venv(repo) || '.venv', 'bin'), path.join(repo, 'node_modules/.bin'), ...all.filter((d) => /\/Python\.framework\//.test(d)), ...all.filter((d) => !LAST.includes(d) && !/\/Python\.framework\//.test(d)), ...all.filter((d) => LAST.includes(d))].join(':'), ...(fs.existsSync(path.join(repo, 'Gemfile')) && { BUNDLE_PATH: path.join(repo, 'vendor/bundle') }) }; };

const plain = (n) => n.toLowerCase().replace(/[-_.]+/g, '-');
// Names in a requirements file. A line with a condition, an address or an option is left alone: whether it counts here is not certain.
export const listed = (text) => text.split('\n').map((l) => l.replace(/(^|\s)#.*/, '').trim()).filter((l) => l && !/^-|;|@|:\/\/|^\.?\//.test(l)).map((l) => l.match(/^[A-Za-z0-9][\w.-]*/)?.[0]).filter(Boolean);
export function projectList(toml) {
  const part = toml.split(/^\[project\]\s*$/m)[1]?.split(/^\[/m)[0] || '', list = part.match(/^dependencies\s*=\s*\[((?:[^\]"']|"[^"]*"|'[^']*')*)\]/m)?.[1] || '';
  return listed([...list.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]).join('\n'));
}
async function python(repo, tmp, signal) {
  const own = venv(repo); if (!own) { const r = await runIn(repo, tmp, "python3 -c 'import importlib.metadata as m; print(*[d.metadata[\"Name\"] for d in m.distributions()], sep=chr(10))'", { write: false, timeout: 15000, signal, extra: ownPath(repo) }); return r.code ? null : new Set(r.stdout.split('\n').filter(Boolean).map(plain)); }
  const out = new Set(); for (const lib of ['lib', 'lib64']) try { for (const v of fs.readdirSync(path.join(repo, own, lib))) for (const d of fs.readdirSync(path.join(repo, own, lib, v, 'site-packages'))) { const n = d.match(/^(.+?)-[^-]+\.(?:dist|egg)-info$/)?.[1]; if (n) out.add(plain(n)); } } catch {} return out;
}
// Everything listed by the project that is not installed: [{ names, command, tool }]. `tool` is a program this Mac lacks for it.
export async function needs(repo, tmp, signal) {
  const has = (f) => fs.existsSync(path.join(repo, f)), out = [];
  try {
    const p = JSON.parse(read(path.join(repo, 'package.json')) || '{}'), names = Object.entries({ ...p.dependencies, ...p.devDependencies }).filter(([n, v]) => !p.optionalDependencies?.[n] && !has(`node_modules/${n}/package.json`) && typeof v === 'string').map(([n]) => n);
    if (names.length && !has('.pnp.cjs')) {
      const by = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lock') || has('bun.lockb') ? 'bun' : 'npm';
      out.push({ names, command: by === 'npm' ? 'npm install --no-audit --no-fund' : `${by} install`, tool: there(by) ? '' : by });
    }
  } catch {}
  // The caches of these live in the chat's own home folder, or in the project.
  const some = (list) => [...new Set(list)], toml = read(path.join(repo, 'Cargo.toml')), home = (d) => fs.existsSync(path.join(tmp, 'home', d)), add = (names, command, tool) => { if (names.length) out.push({ names: some(names), command, tool: there(tool) ? '' : tool }); };
  if (toml && !has('vendor') && !home('.cargo/registry')) add([...toml.matchAll(/^\[(?:dev-|build-)?dependencies\]\s*$([^]*?)(?=^\[|$(?![^]))/gm)].flatMap((m) => m[1].split('\n').filter((l) => !/path\s*=|workspace\s*=/.test(l)).map((l) => l.match(/^([\w-]+)\s*=/)?.[1]).filter(Boolean)), 'cargo fetch', 'cargo');
  if (has('go.mod') && !has('vendor') && !home('go/pkg/mod')) add([...read(path.join(repo, 'go.mod')).matchAll(/^(?:require\s+|\s+)([\w.-]+\.[\w-]+\/\S+)\s+v\d(?!.*\/\/ indirect)/gm)].map((m) => m[1]), 'go mod download', 'go');
  if (has('Gemfile') && !has('vendor/bundle')) add([...read(path.join(repo, 'Gemfile')).matchAll(/^\s*gem\s+['"]([\w-]+)['"]/gm)].map((m) => m[1]), 'bundle install', 'bundle');
  try { if (!has('vendor')) add(Object.keys(JSON.parse(read(path.join(repo, 'composer.json')) || '{}').require || {}).filter((n) => n.includes('/')), 'composer install', 'composer'); } catch {}
  const files = ['requirements.txt', 'requirements-dev.txt'].filter(has), want = [...new Set([...files.flatMap((f) => listed(read(path.join(repo, f)))), ...projectList(read(path.join(repo, 'pyproject.toml')))])];
  if (want.length) {
    const have = await python(repo, tmp, signal), names = have ? want.filter((n) => !have.has(plain(n))) : want;
    if (names.length) out.push({ names, command: installs(`python3 -m pip install ${files.length ? files.map((f) => `-r ${f}`).join(' ') : names.join(' ')}`, repo), tool: there('python3') ? '' : 'python3' });
  }
  return out;
}
const GET = { python3: 'python', cargo: 'rust', bundle: 'ruby', mvn: 'maven', java: 'openjdk', psql: 'postgresql', convert: 'imagemagick' };
const missing = (tool) => `The program ${tool} is not installed on this Mac. ${there('brew') ? `Install it with run: brew install ${GET[tool] || tool}` : 'It can be installed with Homebrew, which is not on this Mac either. Tell the person to get it from https://brew.sh.'}`;
// What this Mac has to work with. Without this list a model guesses, and thinks it can do less than it can.
const KNOWN = ['node', 'npm', 'pnpm', 'yarn', 'bun', 'deno', 'python3', 'pip3', 'uv', 'swift', 'xcodebuild', 'clang', 'cargo', 'go', 'java', 'kotlin', 'ruby', 'php', 'perl', 'dotnet', 'zig', 'lua', 'make', 'cmake', 'git', 'ffmpeg', 'magick', 'sqlite3', 'psql', 'docker', 'brew'];
export const onThisMac = () => KNOWN.filter(there);
// Programs for the whole Mac. Homebrew works outside the sandbox, so only names are taken: no options, no other sources and no second command.
export const programs = (cmd) => cmd.match(/^(?:\S*\/)?brew\s+install((?:\s+[a-z0-9][a-z0-9@+._-]*)+)$/)?.[1].trim().split(/\s+/);
export const tell = (list) => list.map((n) => `Listed by the project but not installed: ${n.names.slice(0, 15).join(', ')}${n.names.length > 15 ? ` and ${n.names.length - 15} more` : ''}. ${n.tool ? missing(n.tool) : `Before you run the project or its tests, install them with run, internet set to true: ${n.command}`}`).join('\n');

const PIP = /(^|[;&|(]\s*)(?:python[\d.]*\s+-m\s+)?pip[\d.]*\s+install\b/;
const INSTALL = new RegExp(`${PIP.source}|(^|[;&|(]\\s*)(?:(?:npm|pnpm|bun)\\s+(?:install|i|ci|add)|yarn(?:\\s+(?:install|add)|\\s*$)|cargo\\s+(?:add|fetch|install)|go\\s+(?:get|mod\\s+(?:download|tidy))|composer\\s+(?:install|require)|bundle\\s+install|gem\\s+install|swift\\s+package\\s+resolve)\\b`);
export const isInstall = (cmd) => INSTALL.test(cmd) || /(^|[;&|(]\s*)yarn\s*$/.test(cmd);
// An install and nothing else, from the usual place for packages. Only this can be allowed once and for all.
export const plainInstall = (cmd) => !/[;|`$<>\n\\]|:\/\/|git[+@]|--?(?:index|registry|extra-index|find-links|userconfig|globalconfig|proxy|trusted-host|prefix|target)\b|(?:^|\s)-[if]\b/.test(cmd) && cmd.split('&&').every((x) => isInstall(x.trim()) || /^\s*(?:cd\s+[\w./-]+|python3? -m venv [\w./-]+)\s*$/.test(x));
// Python packages go into an environment inside the project: a command cannot write anywhere else, and should not.
export const installs = (cmd, repo) => (PIP.test(cmd) && !venv(repo) && !/\bvenv\b/.test(cmd) ? `${VENV} && ${cmd}` : cmd);

// Import names that differ from the name of their package.
export const NAMES = { cv2: 'opencv-python', PIL: 'pillow', yaml: 'pyyaml', sklearn: 'scikit-learn', bs4: 'beautifulsoup4', dotenv: 'python-dotenv', dateutil: 'python-dateutil', serial: 'pyserial', jwt: 'pyjwt', docx: 'python-docx', attr: 'attrs', Crypto: 'pycryptodome' };
// Reads in what a command printed that something was not there, and says what to do about it.
export async function lacking(out, repo, tmp, signal) {
  const node = out.match(/Cannot find (?:module|package) ['"]([^'"]+)['"]/)?.[1], py = out.match(/(?:No module named|standard library module) ['"]?([\w.]+)/)?.[1]?.split('.')[0], tool = out.match(/(?:^|\s)([\w.+-]+): (?:command )?not found\s*$/m)?.[1];
  const bare = node && !/^(?:[./#]|node:|[A-Za-z]:)/.test(node) && node.split('/').slice(0, node[0] === '@' ? 2 : 1).join('/'), local = py && ['', 'src/'].some((d) => fs.existsSync(path.join(repo, `${d}${py}.py`)) || fs.existsSync(path.join(repo, d + py)));
  if (!bare && (!py || local) && !tool) return '';
  const list = await needs(repo, tmp, signal); if (list.length) return tell(list); if (tool) return missing(tool);
  if (/^_?tkinter$/.test(py || '')) return 'This Python has no tkinter, and pip cannot install it. Install it with run: brew install python-tk';
  const name = bare || NAMES[py] || py, file = bare ? 'package.json' : 'requirements.txt';
  return `The package ${name} is not installed, and ${file} does not list it. If the project really needs it${bare ? '' : `, add it to ${file} and`} install it with run, internet set to true: ${bare ? `npm install ${name} --no-audit --no-fund` : installs(`python3 -m pip install ${name}`, repo)}`;
}
