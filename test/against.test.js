import test from 'node:test';
import assert from 'node:assert/strict';
import { speaksAgainst } from '../src/prove.js';

test('only a test that ran and got a wrong result speaks against a fix', () => {
  for (const out of ['AssertionError [ERR_ASSERTION]: 1 !== 3', 'AssertionError: 7 != 10', "TypeError: Cannot read properties of undefined (reading 'x')"]) assert.ok(speaksAgainst({ code: 1, out }), out);
  for (const out of ['SyntaxError: Unexpected token', 'ReferenceError: cart is not defined', "NameError: name 'x' is not defined", "ModuleNotFoundError: No module named 'y'", 'Error: Transform failed with 1 error:\n\u001b[31m[PARSE_ERROR] \u001b[0mUnexpected JSX expression', 'Error: Failed to resolve import "./x" from "a.test.js"']) assert.ok(!speaksAgainst({ code: 1, out }), out);
  assert.ok(!speaksAgainst({ code: 0, out: '' })); assert.ok(!speaksAgainst({ code: 1, out: 'AssertionError', timedOut: true }));
});
