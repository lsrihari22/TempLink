import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../src/utils/password.js';

test('hash verifies with the right password only', async () => {
  const h = await hashPassword('correct horse');
  assert.match(h, /^scrypt\$16384\$8\$1\$/);
  assert.equal(await verifyPassword('correct horse', h), true);
  assert.equal(await verifyPassword('wrong horse', h), false);
});

test('same password hashes differently (random salt)', async () => {
  assert.notEqual(await hashPassword('abcdef'), await hashPassword('abcdef'));
});

test('malformed stored hashes never verify', async () => {
  for (const bad of ['', 'plain', 'scrypt$1$2$3', 'bcrypt$a$b$c$d$e', 'scrypt$x$8$1$AA==$AA==']) {
    assert.equal(await verifyPassword('abcdef', bad), false);
  }
});
