// Test files run at the same time. Without this they would wait for each other's scripted model, as the two apps do.
// It has to be imported before anything of the app.
import os from 'node:os';
import path from 'node:path';
process.env.PATCHLING_TURNS = path.join(process.env.PATCHLING_HOME || os.tmpdir(), `model-${process.pid}.turn`);
