// Test files run at the same time, so each gets a home of its own: its own settings, log, and scripted model.
// It has to be imported before anything of the app.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.PATCHLING_HOME = fs.mkdtempSync(path.join(process.env.PATCHLING_HOME || os.tmpdir(), 'home-'));
