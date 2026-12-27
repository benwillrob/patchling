import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exec } from './exec.js';

// Issue text may come from strangers, so whatever the model runs is treated as hostile:
// no network, no reading the home folder, no writing outside the job folder, no .git writes,
// and no talking to other apps (keychain, Apple events, "open").
function profile(dir, network) {
  const home = fs.realpathSync(os.homedir());
  const q = JSON.stringify;
  const toolchains = ['.rustup', '.nvm', '.pyenv', '.cargo/bin', '.local/share/uv/python'].map((d) => `(subpath ${q(path.join(home, d))})`).join(' ');
  const re = path.join(dir, 'repo').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return `(version 1)
(allow default)
(deny network*)
${network ? '(allow network-outbound (remote tcp "*:443") (remote tcp "*:80") (literal "/private/var/run/mDNSResponder"))' : ''}
(deny file-read-data (subpath ${q(home)}) (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders"))
(allow file-read-data ${toolchains} (subpath ${q(dir)}))
(deny file-write*)
(allow file-write* (subpath ${q(path.join(dir, 'repo'))}) (subpath ${q(path.join(dir, 'tmp'))}) (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))
(deny file-write* (regex #"^${re}/(.*/)?\\.[gG][iI][tT](/|$)"))
(deny mach-lookup)
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.logger") (global-name "com.apple.system.notification_center")${network ? ' (global-name "com.apple.trustd.agent") (global-name "com.apple.SystemConfiguration.configd") (global-name "com.apple.dnssd.service")' : ''})
(deny appleevent-send)
(deny signal)
(allow signal (target same-sandbox))
(deny process-exec (literal "/usr/bin/open") (literal "/usr/bin/osascript") (literal "/bin/launchctl") (literal "/usr/bin/security"))
`;
}

export async function runSandboxed(dir, command, { timeout = 120000, network = false, signal } = {}) {
  dir = fs.realpathSync(dir);
  const tmp = path.join(dir, 'tmp');
  fs.mkdirSync(path.join(tmp, 'home'), { recursive: true });
  const env = {
    PATH: process.env.PATH, HOME: path.join(tmp, 'home'), TMPDIR: tmp + '/', LANG: 'en_US.UTF-8', CI: '1',
    PYTHONDONTWRITEBYTECODE: '1', NO_COLOR: '1', RUSTUP_HOME: path.join(os.homedir(), '.rustup'),
    npm_config_cache: path.join(tmp, 'npm'), PIP_CACHE_DIR: path.join(tmp, 'pip'),
  };
  return exec('/usr/bin/sandbox-exec', ['-p', profile(dir, network), '/usr/bin/nice', '-n', '10', '/bin/bash', '-c', command],
    { cwd: path.join(dir, 'repo'), env, timeout, signal });
}
