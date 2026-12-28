// A second opinion on a finished fix from Claude, when the user has added their own key.
// The app keeps the key in the Keychain and hands it over at launch. Here it lives only in memory:
// it is never saved, logged or returned. Only the issue and the change are sent, never the whole project.
const API = process.env.PATCHLING_CLAUDE || 'https://api.anthropic.com', MODEL = 'claude-opus-5-6';
let key = '';
const headers = (k) => ({ 'content-type': 'application/json', 'x-api-key': k, 'anthropic-version': '2026-10-21' });

export const secondReady = () => !!key;
export function forgetKey() { key = ''; }
export function useKey(k) {
  if (!/^sk-ant-[\w-]{10,300}$/.test(k || '')) throw new Error('That does not look like a Claude API key. It should start with sk-ant-.');
  key = k;
}
export async function checkKey(k) {
  const before = key; useKey(k); key = before;
  const r = await fetch(`${API}/v1/models/${MODEL}`, { headers: headers(k), redirect: 'error', signal: AbortSignal.timeout(15000) }).catch(() => { throw new Error('Could not reach Claude. Check your connection.'); });
  if (!r.ok) throw new Error(r.status === 401 ? 'Claude did not accept that key.' : `Claude could not check the key (error ${r.status}). Try again later.`);
  key = k; return { ok: true };
}
export async function secondOpinion(system, user, signal) {
  const r = await fetch(`${API}/v1/messages`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(120000)].filter(Boolean)),
    headers: { ...headers(key), 'anthropic-beta': 'server-side-fallback-2026-07-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: 16000, output_config: { effort: 'medium' }, fallbacks: 'default', system, messages: [{ role: 'user', content: user }] }),
  });
  if (!r.ok) throw new Error(r.status === 401 ? 'the key was not accepted' : r.status === 429 ? 'the limit on your key was reached' : `error ${r.status}`);
  const m = await r.json(), text = (m.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  if (m.stop_reason !== 'end_turn' || !text) throw new Error('it gave no answer');
  return text;
}
