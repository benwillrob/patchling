import test from 'node:test';
import assert from 'node:assert/strict';
import { switchable, asSeen } from '../src/model.js';

test('thinking can be turned off for models that always think', () => {
  const end = '{%- if add_generation_prompt -%}{{- "<|im_start|>assistant\\n" -}}{%- endif -%}', always = '{{- "<think>" + m.thinking + "</think>" -}}' + end;
  assert.ok(switchable(always).startsWith(always)); assert.match(switchable(always), /not enable_thinking[^]*"<think>\\n\\n<\/think>/);
  assert.match(switchable('{% if x %}</think>{% endif %}{%- if add_generation_prompt -%}{{- "assistant\\n<think>\\n" -}}{%- endif -%}'), /-%}{{- "\\n\\n<\/think>/);
  for (const t of ['', end, always + '{% if enable_thinking %}{% endif %}']) assert.equal(switchable(t), '');
});

test('past answers are sent back exactly as the model saw them', () => {
  const t = '{%- set preserve_thinking = false -%}{{- "<think>" + message.thinking + "</think>" -}}{%- if add_generation_prompt -%}{{- "a" -}}{%- endif -%}';
  assert.match(switchable(t), /"<think>\\n\\n<\/think>" -}}/);
  assert.deepEqual(asSeen([{ role: 'user', content: 'x' }, { role: 'assistant', content: 'y' }, { role: 'assistant', content: 'z', reasoning_content: 'hm' }]).map((m) => m.thinking), [undefined, '\n\n', 'hm']);
});
