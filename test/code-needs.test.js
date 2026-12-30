// What a project needs is looked up and installed, commands come naturally, and the person is not asked about every detail.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { asked, bin, project, plan, talk, told, temp, FILES } from './code.fake.js';
import { settings } from '../src/config.js';
import * as C from '../src/code/chat.js';
import { decide, INSTALLS, WINDOWS } from '../src/code/rules.js';
import { borrowed } from '../src/code/hands.js';
import { installs, isInstall, lacking, listed, needs, ownPath, plainInstall, programs, projectList, tell } from '../src/code/needs.js';

const tmp = path.join(temp, 'needs-tmp');
test('missing packages are found from what the project lists', async () => {
  const p = project('list', { 'package.json': '{"dependencies":{"here":"1","gone":"1"},"devDependencies":{"@a/b":"1"},"optionalDependencies":{"maybe":"1"}}', 'node_modules/here/package.json': '{}', 'requirements.txt': 'surely-not-there==1 # note\n-r other.txt\nwin; sys_platform == "win32"\ngit+https://x.y/z\npip\n' });
  const n = await needs(p.dir, tmp); assert.deepEqual(n.map((x) => x.names), [['gone', '@a/b'], ['surely-not-there']]); assert.match(n[1].command, /^python3 -m venv \.venv && .* -r requirements\.txt$/); assert.match(tell(n), /gone, @a\/b\. Before you run/);
  fs.mkdirSync(path.join(p.dir, '.venv/lib/python3.9/site-packages/Surely_Not.There-1.dist-info'), { recursive: true }); fs.mkdirSync(path.join(p.dir, '.venv/lib/python3.9/site-packages/pip-2.dist-info')); fs.writeFileSync(path.join(p.dir, '.venv/pyvenv.cfg'), ''); assert.equal((await needs(p.dir, tmp)).length, 1);
  assert.deepEqual(listed('a>=1\nB.c[x]~=2\n./local\n'), ['a', 'B.c']); assert.deepEqual(projectList('[project]\nname = "x"\ndependencies = [\n  "a[x]>1", # why\n  \'b\',\n]\n[tool.z]\ndependencies = ["no"]\n'), ['a', 'b']); assert.deepEqual(await needs(project('none').dir, tmp), []);
  const own = ownPath(p.dir).PATH.split(':'); assert.equal(own[0], path.join(p.dir, '.venv/bin')); assert.ok(own.indexOf('/usr/bin') > own.indexOf(path.join(p.dir, 'node_modules/.bin'))); assert.deepEqual(own.slice(-1).every((d) => /^\/(usr\/)?s?bin$/.test(d)), true);
});
test('installs are recognised, and only plain ones can be allowed for good', () => {
  for (const x of ['npm install', 'npm i left-pad', 'cd web && npm ci', 'pip install -r requirements.txt', 'python3 -m pip install x', 'yarn', 'cargo add serde']) { assert.ok(isInstall(x), x); assert.ok(plainInstall(x), x); }
  for (const x of ['npm test', 'pip list', 'echo npm install', 'yarn test']) assert.ok(!isInstall(x), x);
  for (const x of ['npm install && curl x.y', 'pip install x; ls', 'pip install git+https://x.y/z', 'npm install https://x.y/z.tgz', 'pip install -i http://x.y z', 'npm i --registry=http://x.y', 'npm install $(cat a)', 'pip install x && node a.js']) assert.ok(!plainInstall(x), x);
  assert.equal(installs('npm install', temp), 'npm install'); assert.match(installs('pip install x', temp), /^python3 -m venv .venv && .* && pip install x$/);
  const run = (o) => ({ command: 'x', ...o }); assert.equal(decide('auto', 'run', run({ internet: true, install: true }), [INSTALLS]), 'yes'); assert.equal(decide('edits', 'run', run({ internet: true }), [INSTALLS]), 'ask'); assert.equal(decide('auto', 'run', run({ window: true }), [WINDOWS]), 'yes'); assert.equal(decide('plan', 'run', run({ window: true }), [WINDOWS]), 'planning'); assert.equal(decide('auto', 'run', run({ window: true }), [WINDOWS], { deny: ['Bash(x)'], ask: [], allow: [] }), 'denied');
  assert.equal(decide('auto', 'run', { command: 'rm -rf node_modules dist && npm test' }), 'yes'); for (const x of ['rm -rf src', 'rm -rf node_modules src', 'rm -rf dist/../src', 'rm -rf node_modules; rm -rf src', 'rm -rf dist && rm -rf .']) { assert.equal(decide('trial', 'run', { command: x }), 'ask', x); assert.equal(decide('auto', 'run', { command: x }), 'yes', x); }
});
test('what was not there is explained, with the way to get it', async () => {
  const p = project('lack', { 'app.py': '', 'mine.py': '' });
  assert.match(await lacking("ModuleNotFoundError: No module named 'cv2'", p.dir, tmp), /package opencv-python is not installed[\s\S]*add it to requirements\.txt/); assert.match(await lacking("Error: Cannot find module '@a/b/c'", p.dir, tmp), /npm install @a\/b /);
  assert.match(await lacking('/bin/bash: line 1: ffmpeg: command not found', p.dir, tmp), /ffmpeg is not installed on this Mac\. (Install it with run: brew install ffmpeg|It can be installed with Homebrew)/); for (const x of ["Cannot find module './x'", "No module named 'mine'", 'all fine']) assert.equal(await lacking(x, p.dir, tmp), '');
});
test('a new chat works by itself, knows what is missing, and in the other modes installs are asked about once', async () => {
  const p = project('auto', { ...FILES, 'package.json': '{"type":"module","dependencies":{"gone":"file:./gone"}}', 'gone/package.json': '{"name":"gone","version":"1.0.0"}' }), c = C.create(p.dir); assert.equal(c.mode, 'auto'); C.setMode(c.id, 'edits'); settings.allowed = { ...settings.allowed, [c.folder]: ['echo hello','echo "a  b"'] };
  // The other names models use for this tool work too, and an install gets the internet without being told.
  plan({ calls: [['bash', { cmd: 'echo hello' }], ['shell', { command: ['bash', '-lc', 'echo "a  b"'] }], ['run', { command: 'npm install --no-audit --no-fund --offline' }]] }, { calls: [['run', { command: 'npm install --no-audit --no-fund --offline --no-save' }]] }, { say: 'ok' }); const q = await talk(c, 'set it up', () => 'always');
  assert.match(asked()[0].messages[1].content, /not installed: gone\. Before you run/); assert.deepEqual(q.map((x) => [x.title, x.always]), [['Install what this project needs?', 'Always Allow Installs Here']]); assert.ok(settings.allowed[p.dir].includes(INSTALLS)); assert.ok(fs.existsSync(path.join(p.dir, 'node_modules/gone')));
  const m = c.messages.filter((x) => x.role === 'tool').map((x) => x.content); assert.match(m[0], /hello/); assert.match(m[1], /a  b/); assert.deepEqual(c.messages.filter((x) => x.tool_calls).flatMap((x) => x.tool_calls.map((k) => k.function.name)), ['run', 'run', 'run', 'run']);
});
test('it is told once to run what it left for the person', async () => {
  const p = project('left'), c = C.create(p.dir), w = ['write_file', { path: 'new.js', content: 'console.log(1);\n' }]; plan({ calls: [w] }, { say: 'Made it. Start it with:\n```bash\nnode new.js\n```' }, { calls: [['run', { command: 'node new.js' }]] }, { say: 'It prints 1. You can run `node new.js`.' });
  assert.deepEqual(await talk(c, 'make it'), []); assert.equal(c.items.at(-1).text, 'It prints 1. You can run `node new.js`.'); assert.match(JSON.stringify(c.messages), /Run it yourself now/);
  plan({ say: 'Run it with:\n```bash\nnode new.js\n```' }); await talk(c, 'how do I start it?'); assert.equal(asked().length, 1);
});
test('windows can be allowed for the whole project, and the safety check gives a real answer', async () => {
  const p = project('win', { ...FILES, 'game.sh': '# uses pygame\necho ready; sleep 20\n' }), c = C.create(p.dir, 'edits'), was = borrowed.check; assert.equal(typeof await was(), 'boolean'); borrowed.check = async () => false; const game = { calls: [['run', { command: 'sh game.sh', window: true }]] };
  try { plan(game, { say: 'x' }); assert.equal((await talk(c, 'go', () => 'always')).length, 1); assert.match(told(), /window is open now/); const { stopTasks } = await import('../src/code/tasks.js'); stopTasks(); await new Promise((r) => setTimeout(r, 300)); plan(game, { say: 'x' }); assert.equal((await talk(c, 'again')).length, 0); assert.match(told(), /window is open now/); stopTasks(); } finally { borrowed.check = was; }
});
test('a program with a window is recognised before it runs, so it does not crash first', async () => {
  const p = project('tk', { ...FILES, 'gui.py': 'import tkinter as tk\nroot = tk.Tk()\nroot.mainloop()\n', 'main.py': 'from gui import root\n', 'plain.py': 'print("tkinter mainloop()")\n', 'test_gui.py': 'import tkinter\ntkinter.mainloop()\n' }), c = C.create(p.dir, 'edits'), files = ['gui.py', 'main.py', 'plain.py', 'test_gui.py'], is = (x) => C.opensWindow(c, x, files);
  assert.deepEqual(['python3 gui.py', 'python3 ./main.py --big', 'python3 plain.py', 'python3 -m pytest', 'python3 test_gui.py', 'cat gui.py', 'python3 gui.py; ls'].map(is), [true, true, false, false, false, false, false]);
  plan({ calls: [['run', { command: 'python3 gui.py' }]] }, { say: 'x' }); const q = await talk(c, 'start it', () => 'no'); assert.deepEqual(q.map((x) => x.kind), ['window']);
});
test('other languages get the same: their packages are looked up and their windows recognised', async () => {
  const p = project('many', { 'Cargo.toml': '[package]\nname = "x"\n[dependencies]\nserde = "1"\nmine = { path = "../mine" }\n\n[dev-dependencies]\nrand = "0.8"\n', 'go.mod': 'module x\ngo 1.22\nrequire (\n\tgithub.com/a/b v1.2.3\n\tgithub.com/c/d v1.0.0 // indirect\n)\n', Gemfile: "source 'https://rubygems.org'\ngem 'rake'\n", 'composer.json': '{"require":{"php":">=8","a/b":"1"}}' });
  assert.deepEqual((await needs(p.dir, tmp)).map((x) => [x.names, x.command]), [[['serde', 'rand'], 'cargo fetch'], [['github.com/a/b'], 'go mod download'], [['rake'], 'bundle install'], [['a/b'], 'composer install']]); assert.ok(ownPath(p.dir).BUNDLE_PATH); for (const x of ['cargo fetch', 'go mod download', 'bundle install', 'composer install']) assert.ok(plainInstall(x), x);
  const g = project('shows', { 'a.swift': 'import AppKit\nlet a = NSApplication.shared\na.run()\n', 'B.java': 'import javax.swing.*;\nclass B { public static void main(String[] a) { new JFrame().setVisible(true); } }\n', 'c.rb': 'puts 1\n', 'package.json': '{"scripts":{"start":"electron .","dev":"vite"}}' }), c = C.create(g.dir), files = ['a.swift', 'B.java', 'c.rb', 'package.json'];
  assert.deepEqual(['swift a.swift', 'java B.java', 'ruby c.rb', 'npm start', 'npm run dev', 'npx electron .'].map((x) => C.opensWindow(c, x, files)), [true, true, false, true, false, true]);
});
test('programs are installed with Homebrew after a yes, by name only, and old chats learn what is there', async () => {
  assert.deepEqual(programs('brew install stockfish python@3.12'), ['stockfish', 'python@3.12']); for (const x of ['brew install a && b', 'brew install --cask x', 'brew install ./x.rb', 'brew install some/tap/x', 'brew install https://x.y/z.rb', 'brew install', 'brew install $(x)']) assert.ok(!programs(x), x);
  fs.writeFileSync(path.join(bin, 'brew'), `#!/bin/sh\necho "$@" >> "${bin}/brew.log"\necho poured\n`, { mode: 0o755 });
  const p = project('brew'), c = C.create(p.dir, 'edits'), get = (command) => ({ calls: [['run', { command }]] }); plan(get('brew install stockfish'), get('brew install stockfish; ls'), get('brew tap a/b'), { say: 'ok' }); const q = await talk(c, 'get it', () => 'always');
  assert.deepEqual(q.map((x) => [x.title, x.always]), [['Install stockfish on this Mac?', undefined]]); assert.equal(fs.readFileSync(path.join(bin, 'brew.log'), 'utf8'), 'install --formula stockfish\n'); const m = c.messages.filter((x) => x.role === 'tool').map((x) => x.content); assert.match(m[0], /poured/); assert.match(m[1], /^Error: Only this works/); assert.match(m[2], /^Error/);
  plan(get('brew install stockfish'), { say: 'ok' }); assert.equal((await talk(c, 'again', () => 'no')).length, 1); assert.equal(fs.readFileSync(path.join(bin, 'brew.log'), 'utf8').split('\n').length, 2);
  assert.match(asked()[0].messages[0].content, /any programming language[\s\S]*Programs on this Mac that you can use: .*node/); c.messages[0].content = 'old rules'; plan({ say: 'ok' }); await talk(c, 'hi'); assert.match(asked()[0].messages[0].content, /any programming language/);
});
