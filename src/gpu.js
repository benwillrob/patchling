import os from 'node:os';
import { spawnSync } from 'node:child_process';

// macOS lets the graphics chip use about three quarters of the memory. The person can allow five sixths by running
// mac/gpu-memory.sh once. macOS forgets the setting at every restart, so the app sets it again each time it opens.
// Without that permission sudo refuses at once, asks nothing, and the normal limit stays.
const NAME = 'iogpu.wired_limit_mb', mb = Math.floor((os.totalmem() / 1024 ** 2) * 5 / 6);
const run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).stdout || '';
export function gpuGB() {
  if (process.env.PATCHLING_PARENT) run('/usr/bin/sudo', ['-n', '/usr/sbin/sysctl', `${NAME}=${mb}`]);
  return (parseInt(run('/usr/sbin/sysctl', ['-n', NAME]), 10) || 0) / 1024; // 0 is the normal limit
}
