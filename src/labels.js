// Some models write everything as one text with labels in it: what is thinking, what is for the person, what goes to a tool.
//   to=self<|message|>Empty folder...<|eom|><|start|>assistant to=user<|message|>Done.<|eot|>
// The program that runs the model should take those apart, but it does not know the labels of every model. Then all of it
// arrives as the answer, thoughts included. So what still has labels is taken apart here, for any model and any server.
const HEAD = /^\s*(?:<\|start\|>)?\s*(?:assistant)?\s*((?:to=|<\|channel\|>)[^\n]{0,160}?)<\|message\|>/, NEXT = /^[^]{0,400}?<\|message\|>/, END = /<\|(?:eom|eot|end|return|call|end_of_text|start)\|>/;
const STARTS = ['<|start|>', 'assistant', 'to=', '<|channel|>', '<think>'];
const kindOf = (head) => {
  const to = head.match(/to=([\w.:-]+)/)?.[1] || '', channel = head.match(/<\|channel\|>\s*(\w+)/)?.[1] || '';
  if (to && !/^(?:self|user|commentary|final|assistant|all)$/i.test(to)) return `tool:${to.replace(/^functions?\./, '')}`;
  return /^self$/i.test(to) || (!to && /^(?:analysis|think\w*|reasoning)$/i.test(channel)) ? 'thought' : 'text';
};
// Whether this could still turn into one of the labels a text can start with.
function maybe(s) {
  let t = s.trimStart(); if (!t) return true; if (/\n/.test(t.trimEnd()) || t.length > 220) return false;
  t = t.replace(/^<\|start\|>\s*/, '').replace(/^assistant(?=\s|<|to=|$)\s*/, ''); return !t || /^(?:to=|<\|channel\|>)/.test(t) || STARTS.some((x) => x.startsWith(t));
}
// The end of a text that may be the first half of a label is kept back until the rest is there.
const half = (s) => s.match(/<(?:\|(?:\w*\|?)?|\/(?:t(?:h(?:i(?:n(?:k)?)?)?)?)?)?$/)?.[0].length || 0;

// Takes a text bit by bit. `out(kind, text)` gets 'thought', 'text' or 'tool:NAME', without the labels.
export function sorter(out) {
  let buf = '', state = 'start', kind = 'text', any = {}, fresh = false;
  const give = (t) => { if (!t) return; if (fresh) { if (!t.trim()) return; t = `${any[kind] && !kind.startsWith('tool:') ? '\n\n' : ''}${t.trimStart()}`; fresh = false; } any[kind] = true; out(kind, t); };
  const go = (last) => {
    for (;;) {
      if (state === 'start') {
        const h = buf.match(HEAD); if (h) { kind = kindOf(h[1]); buf = buf.slice(h[0].length); state = 'body'; fresh = true; continue; }
        if (/^\s*<think>/.test(buf)) { kind = 'thought'; buf = buf.replace(/^\s*<think>/, ''); state = 'think'; fresh = true; continue; }
        if (!last && maybe(buf)) return; state = 'plain'; continue;
      }
      if (state === 'plain') { give(buf); buf = ''; return; }
      if (state === 'head') { const h = buf.match(NEXT); if (h) { kind = kindOf(h[0]); buf = buf.slice(h[0].length); state = 'body'; fresh = true; continue; } if (last) buf = ''; return; }
      const e = buf.match(state === 'think' ? /<\/think>/ : END); if (e) { give(buf.slice(0, e.index)); buf = buf.slice(e.index + e[0].length); if (state === 'think') { kind = 'text'; state = 'plain'; buf = buf.trimStart(); fresh = true; if (!buf) return; } else state = 'head'; continue; }
      const keep = last ? 0 : half(buf); give(buf.slice(0, buf.length - keep)); buf = buf.slice(buf.length - keep); return;
    }
  };
  return { push(t) { buf += t; go(false); }, end() { go(true); } };
}

// Puts together a message from its bits. What was written for a tool becomes a call, when the server did not see one itself.
export function gatherer(onDelta = () => {}) {
  const m = { content: '', thought: '' }, tools = [];
  const s = sorter((kind, t) => {
    if (kind === 'text') { m.content += t; onDelta({ text: t }); } else if (kind === 'thought') { m.thought += t; onDelta({ thought: t }); }
    else { const name = kind.slice(5); if (!tools.length || tools.at(-1).name !== name || tools.at(-1).done) tools.push({ name, text: '' }); tools.at(-1).text += t; }
  });
  return { push: s.push, end() {
    s.end(); // some leave out the first mark, because it stood in what they were sent
    if (!m.thought && /<\/think>/.test(m.content) && !/<think>/.test(m.content)) { const [a, ...b] = m.content.split('</think>'); m.thought = a.trim(); m.content = b.join('</think>').trim(); }
    const calls = tools.flatMap((t) => { try { const a = JSON.parse(t.text); return a && typeof a === 'object' ? [{ id: '', type: 'function', function: { name: t.name, arguments: t.text.trim() } }] : []; } catch { return []; } });
    return { ...m, calls };
  } };
}
// The same for a whole message.
export function tidy(m) {
  if (typeof m?.content !== 'string' || !m.content) return m; const g = gatherer(); g.push(m.content); const r = g.end(); if (r.content === m.content) return m;
  const thought = [m.reasoning_content, r.thought].filter(Boolean).join('\n\n'); return { ...m, content: r.content, ...(thought && { reasoning_content: thought }), ...(!m.tool_calls?.length && r.calls.length && { tool_calls: r.calls.map((c, i) => ({ ...c, id: `call_${i}` })) }) };
}
// Whether something of a label is still in an answer.
export const labelled = (text) => /<\|\w+\|>|<\/?think>|^\s*to=\w+/.test(text || '');
