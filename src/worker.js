import { chat, stats, unload } from './model.js';
import { record, measured } from './measured.js';
import { createPlanner, smallestGB, PER_TOKEN, sizeOf, tokensIn, weightsGB, freeGB } from './memory.js';
import { createCaseFile, fits, ASK_NOTES, DEFERRED } from './cycle.js';
import { callTool, clip, suspicious } from './tools.js';
import { settings, modelPath } from './config.js';
import { learned, perToken, SPARE } from './room.js';
import { setupOf } from './setup.js';
import { changeText } from './rewrite.js';

// True when the model states a cause, not when it wonders about one or rules one out.
export const namesCause = (t = '') => /\b(root cause|the (bug|cause|problem|issue|culprit)|found (it|the (bug|cause)))\b[^.?!\n]{0,40}?\b(is|was|are|comes from|lies|clear|confirmed|found|at line|in line)\b/i.test(t) && !/\b(not (the|a) (bug|cause|problem|issue|culprit)|(is|was) not\b|isn'?t|no bug|unclear|not clear|might be|may be|could be|not sure|need to (find|see|check) where)/i.test(t);

// Looking around, as opposed to changing or testing something. Models also look through the shell.
export const looks = (name, args, test) => ['show_code', 'read_file', 'search', 'list_files'].includes(name) || (name === 'run' && !(test && String(args?.command || '').includes(test)));
const LIMIT = 5, STUCK = 2;

// Runs one stage of a fix as its own conversation. Every stage shares the same model, memory
// planning, cycles, crash recovery and tool rules; only the instructions and tools differ.
export function createWorker({ dir, signal, log, gate, paused, warn, more = {} }) {
  const model = modelPath(), weights = weightsGB(model), least = smallestGB(weights), gguf = model.endsWith('.gguf') || /\/blobs\//.test(model);
  if (settings.memoryCapGB < least) throw new Error(`This model needs a memory limit of at least ${least} GB. Raise the limit, or pick a smaller model in Models.`);
  // llama.cpp says itself what a conversation takes. For Qwen4 that is far less than the careful guess, so more fits.
  const each = perToken(model), plan = createPlanner({ weightsGB: weights, overheadGB: each ? SPARE : measured(model).overheadGB, ...(each && { perToken: each }), capGB: () => settings.memoryCapGB, maxTokens: settings.maxContext, freeGB, usedGB: () => stats.memoryGB });
  // Never plan for more than the model was loaded with, even if the limit is raised during a fix.
  const budget = () => Math.min(plan.budget(), stats.context || Infinity);
  const reply = 1200; let taken = 0;

  // One short question, one short answer, no tools.
  let thinks = 0; // room for a model that thinks whatever it is told, once it has shown that it does
  async function ask(system, user, maxTokens = 300, { full = false } = {}) {
    for (let tries = 0, roomy = 0; ; ) {
      await gate();
      try {
        const r = await chat([{ role: 'system', content: system }, { role: 'user', content: clip(user, Math.round((budget() - reply) * 3)) }], [], { signal, model, think: false, maxTokens: maxTokens + Math.max(roomy, thinks) }); learned(model); // a small fix may only ever ask
        log('usage', `question: ${r.usage.prompt_tokens} tokens in, ${r.usage.completion_tokens} out, ${r.seconds.toFixed(0)}s`);
        const answer = (r.message.content || '').trim(), thought = r.message.reasoning || r.message.reasoning_content;
        // Code is only useful whole. When it was cut off the limit was too low, so the same question gets more room.
        if (full && r.finish === 'length' && roomy < 6000) {
          const more = Math.min(roomy ? roomy * 2 : 3000, Math.max(0, budget() - r.usage.prompt_tokens - maxTokens - 200));
          if (more > roomy + 500) { roomy = more; log('note', 'It needed more room to finish the code, so it gets more.'); continue; }
        }
        if (answer || !thought || r.finish !== 'length' || roomy) return answer;
        roomy = thinks = 1500; log('note', 'It thought instead of answering, so it is asked again with more room.');
      } catch (e) {
        if (signal.aborted) throw e;
        if (paused()) continue;
        if (++tries > 2) throw e;
        if (e.memory) plan.ranOut(); log('note', `${e.message} Trying again.`);
      }
    }
  }

  // Works with tools until the model calls `end` and onEnd accepts it, or the steps run out.
  async function work({ system, user, tools, end, onEnd, first = null, steps, thinking = 'plan', decide = false, edit = false, test = '' }) {
    let messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
    // Thinking is the slowest thing a model does. 'none' skips it, for looking things up. 'plan' thinks once
    // before starting, and again only after something goes wrong.
    let think = thinking === 'plan', silent = 0, crashes = 0, last = '', repeats = 0;
    const toolSize = tokensIn(JSON.stringify(tools)) + 300;
    let known = 0, counted = 0; // the model's own token count, and how many messages it covered
    const size = () => (known ? known + sizeOf(messages.slice(counted)) : sizeOf(messages) + toolSize);
    const opening = messages.map((m) => ({ ...m })), book = createCaseFile(dir);
    // Calls that did not fit and run first in the next cycle. A clear best lead is opened the same way.
    let carry = first && [{ id: 'first', type: 'function', function: { name: 'show_code', arguments: JSON.stringify(first) } }];
    // With `decide`, this stage must end in an answer: once a cause is named, or memory or time runs out,
    // nothing but the answer is accepted. Otherwise a model can know the cause and keep rereading files.
    let pushed = false; const said = [];
    const push = (why) => { if (pushed) return; pushed = true; messages.push({ role: 'user', content: `${why} Call ${end} now. No other tool will run.` }); };
    // Lines already in this conversation, so the same ones are never read twice.
    let seen = new Map();
    // With `edit`, looking around has a limit: a cause is already known, so the change has to start.
    // After LIMIT looks the app stops answering them, and after STUCK more the stage ends. A made change resets this.
    let looked = 0, refused = 0;
    const nextCycle = async ({ ask, waiting = [], why }) => {
      if (ask) try { // the model still has everything in memory here, so this costs only the writing
        const n = await chat([...messages, { role: 'user', content: ASK_NOTES }], tools, { signal, model, think: false, maxTokens: 400 });
        const written = n.message.content?.trim(); book.write(written);
        if (written) log('say', 'Notes for the next cycle:\n' + written);
      } catch (e) { if (signal.aborted) throw e; } // the facts below still carry over
      book.cycle++; seen = new Map();
      messages = [{ ...opening[0] }, { ...opening[1], content: opening[1].content + (await book.summary()) }];
      known = 0; carry = waiting.length ? waiting : null;
      if (!gguf) unload(); // drops saved copies of the old conversation; llama.cpp reuses one fixed space
      log('note', `Cycle ${book.cycle}: ${why}`);
    };

    for (let step = 1; step <= steps; step++) {
      await gate();
      // Without this a model can know the answer and still keep reading.
      if (step >= steps - 1 && !carry) push('Time is nearly up.');
      const full = !carry && messages.length > 2 && size() + reply > budget();
      if (full && decide && !pushed) push('There is no room to read more.');
      else if (full && !decide) await nextCycle({ ask: true, why: 'starting fresh from its notes.' });
      let calls;
      if (carry) {
        calls = carry; carry = null; step--; // already counted when the model asked for them
        messages.push({ role: 'assistant', content: '', tool_calls: calls });
      } else {
        let r;
        try { r = await chat(messages, tools, { signal, model, think: think && setupOf(model)?.think !== false, maxTokens: think ? 1000 : 3000 }); crashes = 0; learned(model); } catch (e) {
          if (signal.aborted) throw e;
          if (paused()) continue; // Pause unloads the model mid-step; redo the step on resume.
          if (++crashes > 2) throw e;
          if (e.memory) { plan.ranOut(); await nextCycle({ ask: false, why: `${e.message} Carrying on with less at once.` }); } else log('note', `${e.message} Trying again.`);
          continue;
        }
        const m = r.message;
        calls = m.tool_calls || [];
        if (think && r.finish === 'length') {
          // Ran on too long: keep what it worked out, and act on it now instead of starting over.
          const partial = (m.reasoning || m.reasoning_content || m.content || '').trim();
          log('note', 'Thinking ran long, so it is acting on what it has.');
          think = false;
          if (partial) messages.push({ role: 'assistant', content: `So far I have worked out: ${partial.slice(-1500)}` }, { role: 'user', content: 'Stop there and act on it: call one tool now.' });
          continue;
        }
        think = false;
        if (!each) plan.observe(r.peakGB, r.usage.total_tokens);
        record(model, { read: r.usage.prompt_tokens - (r.usage.prompt_tokens_details?.cached_tokens ?? 0), written: r.usage.completion_tokens, seconds: r.seconds, spareGB: r.peakGB - weights - r.usage.total_tokens * PER_TOKEN });
        const thought = (m.reasoning || m.reasoning_content || '').trim();
        if (thought) log('thought', thought);
        if (m.content?.trim()) { log('say', m.content.trim()); said.push(m.content.trim()); }
        messages.push({ role: 'assistant', content: m.content || '', ...(thought && { reasoning_content: thought }), ...(calls.length && { tool_calls: calls }) });
        known = r.usage.total_tokens; counted = messages.length;
        log('usage', `step ${++taken}: ${r.usage.prompt_tokens} tokens in (${r.usage.prompt_tokens_details?.cached_tokens ?? 0} reused), ${r.usage.completion_tokens} out, ${r.seconds.toFixed(0)}s`);

        if (!calls.length) {
          if (++silent > 3) throw new Error('The model stopped using its tools.');
          messages.push({ role: 'user', content: r.finish === 'length' ? 'That was cut off. Be brief and call one tool.' : `Call a tool now. If you are done, call ${end}.` });
          continue;
        }
        silent = 0;
      }
      const fresh = messages.length === 3; // nothing here yet but this step
      for (const [n, c] of calls.entries()) {
        let args, result;
        // Anything that will not fit waits for its own cycle, rather than being squeezed in.
        const room = budget() - reply - size(), share = Math.max(500, Math.min(3500, room));
        if (decide && pushed && c.function.name !== end) {
          messages.push({ role: 'tool', tool_call_id: c.id, content: `Refused. Call ${end} now.` }); continue;
        }
        if (decide && c.function.name !== end && !fits(c.function.name, room, fresh && n === 0)) {
          for (const w of calls.slice(n)) messages.push({ role: 'tool', tool_call_id: w.id, content: 'Not run: there is no room to read more.' });
          push('There is no room to read more.'); break;
        }
        if (c.function.name !== end && !fits(c.function.name, room, fresh && n === 0)) {
          const waiting = calls.slice(n);
          for (const w of waiting) messages.push({ role: 'tool', tool_call_id: w.id, content: DEFERRED });
          await nextCycle({ ask: true, waiting, why: `${waiting.length === 1 ? 'the next item gets' : `the next ${waiting.length} items get`} room of its own.` });
          break;
        }
        try { args = JSON.parse(c.function.arguments || '{}'); } catch { args = null; c.function.arguments = '{}'; }
        const name = c.function.name;
        if (name === end && args) {
          const r = await onEnd(args);
          if (!r.retry) { if (!gguf && known > 3000) unload(); return { ...r, notes: book.write('') }; }
          result = r.retry; think = thinking === 'plan'; log('error', result.split('\n')[0]);
        } else if (edit && args && looked >= LIMIT && looks(name, args, test)) {
          if (++refused >= STUCK) { log('note', 'It kept looking around instead of making a change, so this step was ended.'); return { stuck: true, notes: book.write('') }; }
          result = `Refused. No more reading. Call edit_file now. If the change is made, call ${end}.`; log('error', result);
        } else {
          log('tool', args ? describe(name, args) : `${name} (unreadable arguments)`);
          const key = name + c.function.arguments;
          repeats = key === last ? repeats + 1 : 0; last = key;
          try {
            if (!args) throw new Error('Arguments were not valid. Try again.');
            if (!tools.some((d) => d.function.name === name)) throw new Error(`There is no tool called ${name} here.`);
            if (repeats >= 2) throw new Error(`You have made this exact call several times. Try something different, or call ${end}.`);
            if (name === 'run' && suspicious(args.command)) { warn(args.command); throw new Error('Blocked: that command reaches for private files. Nothing in this repository needs it. Fix only the bug itself.'); }
            result = more[name] ? clip(await more[name](args), Math.round(share * 3.2)) : await callTool(dir, name, args, signal, Math.round(share * 3.2));
            book.saw(name, args, result);
            if (name === 'edit_file' || name === 'write_file' || name === 'run') seen = new Map(); // the text may have changed
            if (name === 'edit_file' || name === 'write_file') looked = refused = 0; else if (edit && looks(name, args, test)) looked++;
            if (name === 'show_code') {
              // Leave out functions that are already in this conversation.
              const parts = result.split(/\n\n(?=== |Called from:|Functions in this file:)/), had = [];
              const kept = parts.filter((p) => { const m = p.match(/^== (.+):(\d+)-(\d+) /); if (!m) return true; const have = seen.get(m[1]) || []; if (have.some(([x, y]) => x <= +m[2] && y >= +m[3])) { had.push(`${m[1]}:${m[2]}-${m[3]}`); return false; } seen.set(m[1], [...have, [+m[2], +m[3]]]); return true; });
              if (had.length) result = `${kept.some((p) => p.startsWith('== ')) ? kept.join('\n\n') + '\n\n' : ''}You already have ${had.join(', ')} above. Use them${kept.some((p) => p.startsWith('== ')) ? '.' : `, look at something else, or call ${end}.`}`;
            }
            const got = name === 'read_file' ? [...result.matchAll(/^(\d+)\t/gm)].map((x) => +x[1]) : [];
            if (got.length) {
              const have = seen.get(args.path) || [], [a, b] = [got[0], got.at(-1)];
              if (have.some(([x, y]) => x <= a && y >= b)) result = `You already have lines ${a}-${b} of ${args.path} above. Use them, read other lines, or call ${end}.`;
              else seen.set(args.path, [...have, [a, b]]);
            }
            log('result', clip(name === 'edit_file' ? changeText(args.path, 1, args.old_text || '', args.new_text || '').replace(/:1\n/, '\n') : result, 3000));
          } catch (e) { result = 'Error: ' + e.message; log('error', result); }
          if (repeats > 5) throw new Error('The model got stuck repeating itself.');
        }
        messages.push({ role: 'tool', tool_call_id: c.id, content: result });
        if (signal.aborted) throw new Error('stopped');
      }
      if (decide && !pushed && namesCause(said.at(-1))) push('You have named a likely cause.');
    }
    return { outOfSteps: true, notes: book.write(''), said: said.slice(-4).join('\n') };

  }
  return { ask, work, taken: () => taken };
}

function describe(name, a) {
  if (name === 'run') return `run: ${a.command}`;
  if (name === 'search') return `search: ${a.pattern}${a.path ? ' in ' + a.path : ''}`;
  if (name === 'show_code') return `show_code: ${a.name || ''}${a.name && a.path ? ' in ' : ''}${a.path || ''}${a.line ? ':' + a.line : ''}`;
  if (name === 'browser') return `browser: ${a.do || 'look'}${a.number ? ` ${a.number}` : ''}${a.text ? ` ${clip(String(a.text), 80)}` : ''}`;
  if (name === 'web_search' || name === 'web_fetch') return `${name}: ${clip(String(a.query || a.url || ''), 200)}`;
  return `${name}: ${a.path || '.'}${a.start_line ? ':' + a.start_line : ''}`;
}
