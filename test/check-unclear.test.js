import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCheck } from '../src/agent.js';
test('an explanation without a yes or no is unclear, not a no', () => {
  assert.equal(parseCheck('The code assigns the copy name to `state.name`, so the typed name is lost.', 'state.name = copy;').unclear, true);
  assert.equal(parseCheck('It sets a name.\nNO, it is about colours.', 'x').unclear, false); assert.ok(parseCheck('It sets a name.\nYES state.name = copy;', 'state.name = copy;').ok);
});
