import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedType } from '../src/middleware/fileType.js';

test('no allow-lists configured: every type is allowed', () => {
  assert.equal(isAllowedType('application/x-msdownload', '.exe', null, null), true);
});

test('MIME allow-list is enforced (case-insensitive)', () => {
  const mimes = new Set(['image/png', 'application/pdf']);
  assert.equal(isAllowedType('image/png', '.png', mimes, null), true);
  assert.equal(isAllowedType('IMAGE/PNG', '.png', mimes, null), true);
  assert.equal(isAllowedType('application/x-msdownload', '.pdf', mimes, null), false);
});

test('extension allow-list is enforced, and both lists must pass', () => {
  const mimes = new Set(['image/png']);
  const exts = new Set(['.png']);
  assert.equal(isAllowedType('image/png', '.PNG', mimes, exts), true);
  assert.equal(isAllowedType('image/png', '.exe', mimes, exts), false);
  assert.equal(isAllowedType('text/plain', '.png', mimes, exts), false);
});
