import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exec } from './exec.js';

// Issue text may come from strangers, so whatever the model runs is treated as hostile:
// no network, no reading the home folder, no writing outside the job folder, no .git writes,
// and no talking to other apps (keychain, Apple events, "open").
// `repo` is the only folder that can be changed. In the person's own project a command they allowed themselves
// may also record commits, but never touch git's settings or hooks, because those run later without this sandbox.
function profile(repo, tmp, network, { read = [], write = true, git = false, local = false, hide = [] } = {}) {
  const home = fs.realpathSync(os.homedir());
  const q = JSON.stringify;
  const toolchains = ['.rustup', '.nvm', '.pyenv', '.cargo/bin', '.local/share/uv/python'].map((d) => `(subpath ${q(path.join(home, d))})`).join(' ');
  const re = repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return `(version 1)
(allow default)
(deny network*)
${network ? '(allow network-outbound (remote tcp "*:443") (remote tcp "*:80") (literal "/private/var/run/mDNSResponder"))' : ''}
${local ? '(allow network-bind (local ip "*:*"))\n(allow network-inbound (local ip "localhost:*"))\n(allow network-outbound (remote ip "localhost:*"))' : ''}
(deny file-read-data (subpath ${q(home)}) (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders"))
(allow file-read-data ${toolchains} ${[...read, repo, tmp].map((d) => `(subpath ${q(d)})`).join(' ')})
${hide.map((h) => `(deny file-read-data (regex #"^${re}/${h}$"))`).join('\n')}
(deny file-write*)
(allow file-write* ${write ? `(subpath ${q(repo)}) ` : ''}(subpath ${q(tmp)}) (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))
(deny file-write* (regex #"^${re}/(.*/)?\\.[gG][iI][tT](/|$)"))
${write && git ? `(allow file-write* (regex #"^${re}/\\.git/(objects|refs|logs)(/|$)") (regex #"^${re}/\\.git/(index|HEAD|ORIG_HEAD|FETCH_HEAD|MERGE_HEAD|MERGE_MSG|MERGE_MODE|AUTO_MERGE|CHERRY_PICK_HEAD|REVERT_HEAD|COMMIT_EDITMSG|packed-refs)(\\.lock|\\.new)?$"))` : ''}
${hide.map((h) => `(deny file-write* (regex #"^${re}/${h}$"))\n${above(h).map((d) => `(deny file-write-unlink (literal ${q(path.join(repo, d))}))`).join('\n')}`).join('\n')}
(deny mach-lookup)
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.logger") (global-name "com.apple.system.notification_center")${network ? ' (global-name "com.apple.trustd.agent") (global-name "com.apple.SystemConfiguration.configd") (global-name "com.apple.dnssd.service")' : ''})
(deny appleevent-send)
(deny signal)
(allow signal (target same-sandbox))
(deny process-exec (literal "/usr/bin/open") (literal "/usr/bin/osascript") (literal "/bin/launchctl") (literal "/usr/bin/security"))
`;
}

// A hidden file must not be read under another name, so it and the folders above it cannot be renamed.
const above = (h) => { const parts = h.split('/').slice(0, -1).map((p) => p.replace(/\\(.)/g, '$1')), out = []; for (const p of parts) { if (/[()*?[\]]/.test(p)) break; out.push([...(out.length ? [out.at(-1)] : []), p].join('/')); } return out; };

export async function runSandboxed(dir, command, options = {}) {
  dir = fs.realpathSync(dir);
  return runIn(path.join(dir, 'repo'), path.join(dir, 'tmp'), command, { ...options, read: [dir] });
}
export async function runIn(repo, tmp, command, { timeout = 120000, signal, ...options } = {}) {
  const { cmd, args, cwd, env } = wrap(repo, tmp, command, options); return exec(cmd, args, { cwd, env, timeout, signal });
}
// `local` lets it open a web address on this Mac, for a server being worked on. `hide` lists files it may not read.
export function wrap(repo, tmp, command, { network = false, read, write, git, local, hide, extra = {} } = {}) {
  fs.mkdirSync(path.join(tmp, 'home'), { recursive: true });
  repo = fs.realpathSync(repo); tmp = fs.realpathSync(tmp); // the sandbox only knows real paths
  const env = {
    PATH: process.env.PATH, HOME: path.join(tmp, 'home'), TMPDIR: tmp + '/', LANG: 'en_US.UTF-8', CI: '1',
    PYTHONDONTWRITEBYTECODE: '1', NO_COLOR: '1', RUSTUP_HOME: path.join(os.homedir(), '.rustup'),
    npm_config_cache: path.join(tmp, 'npm'), PIP_CACHE_DIR: path.join(tmp, 'pip'), ...extra,
  };
  return { cmd: '/usr/bin/sandbox-exec', args: ['-p', profile(repo, tmp, network, { read, write, git, local, hide }), '/usr/bin/nice', '-n', '10', '/bin/bash', '-c', command], cwd: repo, env };
}
