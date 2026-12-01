import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateDeleteKey, hashDeleteKey, verifyDeleteKey } from '../src/utils/deleteKey.js';

test('delete keys are long, random and URL-safe', () => {
  const a = generateDeleteKey();
  const b = generateDeleteKey();
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, b);
});

test('a delete key verifies only against its own hash', () => {
  const key = generateDeleteKey();
  const hash = hashDeleteKey(key);
  assert.notEqual(hash, key); // stored value is not the key itself
  assert.equal(verifyDeleteKey(key, hash), true);
  assert.equal(verifyDeleteKey(generateDeleteKey(), hash), false);
});

test('missing, malformed or unset keys never verify', () => {
  const hash = hashDeleteKey(generateDeleteKey());
  for (const bad of [undefined, null, '', 42, {}, 'x'.repeat(500)]) {
    assert.equal(verifyDeleteKey(bad, hash), false);
  }
  assert.equal(verifyDeleteKey(generateDeleteKey(), null), false); // file uploaded before the feature
  assert.equal(verifyDeleteKey('abc', 'not-hex'), false);
});
