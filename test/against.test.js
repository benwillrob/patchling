import test from 'node:test';
import assert from 'node:assert/strict';
import { speaksAgainst } from '../src/prove.js';

const NEW = "test('gives 3', () => { expect(f()).toBe(3); });", PY = 'def test_three():\n    assert f() == 3';
test('only a new test that ran and got a wrong result speaks against a fix', () => {
  for (const out of ['✖ gives 3 (1ms)\n  AssertionError [ERR_ASSERTION]: 1 !== 3', ' × gives 3 2ms\nAssertionError: expected 1 to be 3']) assert.ok(speaksAgainst({ code: 1, out }, NEW), out);
  assert.ok(speaksAgainst({ code: 1, out: '____ test_three ____\nE       assert 1 == 3\nFAILED tests/a.py::test_three' }, PY));
  // Crashes say nothing about the fix.
  for (const out of ['SyntaxError: Unexpected token', ' × gives 3\nReferenceError: cart is not defined', "NameError: name 'x' is not defined", "ModuleNotFoundError: No module named 'y'", 'Error: Transform failed with 1 error:\n\u001b[31m[PARSE_ERROR] \u001b[0mUnexpected JSX expression', 'Error: Failed to resolve import "./x" from "a.test.js"', " × gives 3\nTypeError: Cannot read properties of undefined (reading 'x')", ' × gives 3\nTestTimeoutError: Test timed out in 5000ms.']) assert.ok(!speaksAgainst({ code: 1, out }, NEW), out);
  // Nor does another test in the file that the new one upset.
  assert.ok(!speaksAgainst({ code: 1, out: ' × renders the page 8ms\n · gives 3\nAssertionError: expected Loading to contain Person' }, NEW));
  assert.ok(!speaksAgainst({ code: 0, out: '' }, NEW)); assert.ok(!speaksAgainst({ code: 1, out: 'AssertionError gives 3', timedOut: true }, NEW));
});
