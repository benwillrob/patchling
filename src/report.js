// The pull request text: what was wrong, what changed, how it was checked.
// The file list and test result come from Patchling Fixit itself, not from the model.

// Model text can echo an issue, so stop it from pinging people or closing other issues.
export const quiet = (s) => String(s || '').trim().replace(/@(?=[\w-])/g, '@\u200b').replace(/\b(fix(?:e[sd])?|close[sd]?|resolve[sd]?)(:?\s+)(?=(?:[\w.-]+\/[\w.-]+)?#\d|https?:)/gi, '$1$2issue ');

export function countChanges(diff) {
  return (diff || '').split(/^(?=diff --git )/m).filter((f) => f.startsWith('diff --git ')).map((f) => {
    const at = f.indexOf('\n@@'), lines = at < 0 ? [] : f.slice(at).split('\n');
    const kind = /^new file mode/m.test(f.slice(0, 400)) ? 'new' : /^deleted file mode/m.test(f.slice(0, 400)) ? 'deleted' : '';
    return { file: f.split('\n')[0].replace(/^diff --git "?a\/.* "?b\//, '').replace(/"$/, ''), kind, added: lines.filter((l) => l.startsWith('+')).length, removed: lines.filter((l) => l.startsWith('-')).length };
  });
}

export function prBody(j) {
  const files = countChanges(j.diff);
  const list = files.slice(0, 30).map((f) => `- \`${f.file}\` (${f.kind ? f.kind + ', ' : ''}+${f.added} −${f.removed})`);
  if (files.length > 30) list.push(`- and ${files.length - 30} more`);
  const ran = String(j.testCommand || '').replace(/(^|\s)\/\S*\/(python[\d.]*)/g, '$1$2');
  const checked = j.check === 'build' && ['passed', 'failed'].includes(j.tests) ? (j.tests === 'passed' ? `This project has no tests. It still builds with this change (\`${ran}\`), which does not prove the fix.` : `**This project has no tests, and it does not build with this change (\`${ran}\`).**${j.baseline === 'failed' ? ' It did not build before the change either.' : ''}`)
    : j.tests === 'passed' ? `Patchling Fixit ran \`${ran}\` on this change and it passed.`
    : j.tests === 'failed' ? `**Patchling Fixit ran \`${ran}\` and it fails on this change.**${j.baseline === 'failed' ? ' It also failed before the change.' : ''}`
    : '**No tests were run.** This repository has no test command that Patchling Fixit could find.';
  const all = { long: ' Only the tests for this code were run, because the whole suite takes longer than a minute.', passed: ' The whole test suite passes too.', broken: ' The whole test suite fails with and without this change.' }[j.whole] || '';
  const sure = { test: 'A new test fails without this change and passes with it, so the fix is confirmed.', bug: 'Patchling Fixit made the reported bug happen with the old code, and it no longer happens with this change. No test for it was added.', review: 'The model compared the change with the issue and judged that it resolves it. No test proves this.', doubt: '**A second look was not convinced that this resolves the issue.** Please check it closely.', against: '**A test written for this issue failed with this change and was left out.** Either the fix is incomplete or that test was wrong. Please check it closely.' }[j.confirmed] || 'Whether this resolves the issue has not been confirmed.';
  return [`Fixes #${j.number}`, '## What was wrong', quiet(j.problem) || quiet(j.summary) || 'Not described.', '## What changed', quiet(j.changes), list.join('\n'), '## How it was checked', checked + all, sure,
    `---\n_Written by a local model with Patchling Fixit${j.auto ? ' and opened automatically' : ''}. Please review before merging._`].filter(Boolean).join('\n\n') + '\n';
}

// True when a project's own rules say it does not take changes written by AI.
// The files where a project says how to contribute.
export const RULES = /^(contributing|agents|ai[_-]?policy|pull_request_template|readme)(\.\w+)*$/i;
export const refusesAI = (rules) => {
  const ai = '(?:\\bAI\\b|\\bLLMs?\\b|\\bA\\.I\\.|artificial intelligence|language models?|generative|chatgpt|copilot)', no = '(?:not (?:be )?(?:accept|allow|permit|merge|welcome)\\w*|(?:do not|don.t|never) (?:use|submit|send|open|post)|no\\b|prohibit\\w*|forbid\\w*|forbidden|ban(?:ned|s)?\\b|reject\\w*|will be closed|refuse\\w*)';
  // "No AI key needed" describes the program, not who may contribute.
  const about = /\b(AI|LLM|A\.I\.) (api |access )?(keys?|tokens?|accounts?|subscriptions?|services?|dependenc\w+|features?|models? (needed|required))\b/gi;
  return String(rules || '').replace(about, 'key').split(/(?<=[.!?])\s+|\n\s*\n|\n\s*[-*#]/).some((s) => new RegExp(`${ai}[^]{0,140}${no}|${no}[^]{0,80}${ai}`, 'i').test(s));
};

// Reasons to keep a fix waiting for a person even when automatic pull requests are on.
// Reasons that stop even a person's click: it would post something broken, or unwelcome, on someone else's project.
export function blockReason(j) {
  if (!j.foreign) return '';
  if (j.noAI) return 'this project does not accept AI-written changes';
  if (j.tests === 'failed') return 'the tests fail, and this is someone else\'s project';
  if (j.confirmed === 'doubt') return 'the final check says it does not fix the issue, and this is someone else\'s project';
  return '';
}
export function holdReason(j) {
  if (j.foreign && !j.random) return 'this project belongs to someone else';
  if (j.foreign && j.noAI) return 'this project says it does not accept AI-written changes';
  if (j.warning) return 'the model tried to reach private files';
  if (j.tests === 'failed') return j.check === 'build' ? 'it does not build' : 'the tests fail';
  if (j.tests !== 'passed') return 'no tests were run';
  if (j.check === 'build') return 'this project has no tests, so only the build was checked';
  // The model's own opinion is not enough to post on someone else's project: small models approve wrong fixes.
  if (j.foreign && j.confirmed !== 'test') return 'no new test proves the fix, and this is someone else\'s project';
  if (j.confirmed === 'against') return 'a test the model wrote for this issue fails with the fix';
  if (!['test', 'bug', 'review'].includes(j.confirmed)) return 'it is not confirmed that this resolves the issue';
  if ((j.files || []).some((f) => f.startsWith('.github/'))) return 'it changes GitHub automation';
  if ((j.diff || '').length > 200000) return 'the change is very large';
  return '';
}
