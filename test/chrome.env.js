// For tests that use the real browser. It has to be imported before code.env.js, which switches it off.
import fs from 'node:fs';
export const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'; if (fs.existsSync(CHROME)) process.env.PATCHLING_CHROME = CHROME;
