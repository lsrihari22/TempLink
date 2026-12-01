import { TEST_STORAGE } from './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { storageService } from '../src/services/storageService.js';

async function readAll(stream: NodeJS.ReadableStream) {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks).toString();
}

test('tmp dir lives inside storage (same filesystem => atomic rename)', () => {
  assert.equal(path.dirname(storageService.tmpDir), TEST_STORAGE);
});

test('save -> stat -> stream -> delete round trip', async () => {
  const tmp = path.join(storageService.tmpDir, 'abc');
  fs.writeFileSync(tmp, 'hello');
  const saved = await storageService.saveFromDisk(tmp, { token: 'f'.repeat(20), originalName: 'Report.PDF' });
  assert.match(saved.storageKey, /^\d{4}\/\d{2}\/\d{2}\/f{20}\.pdf$/);
  assert.equal(saved.size, 5);
  assert.deepEqual(await storageService.stat(saved.storageKey), { exists: true, size: 5 });
  assert.equal(await readAll(storageService.getStream(saved.storageKey)), 'hello');
  await storageService.delete(saved.storageKey);
  assert.deepEqual(await storageService.stat(saved.storageKey), { exists: false });
  await storageService.delete(saved.storageKey); // deleting twice is fine
});

test('hostile extensions are dropped from the key', async () => {
  const tmp = path.join(storageService.tmpDir, 'def');
  fs.writeFileSync(tmp, 'x');
  const saved = await storageService.saveFromDisk(tmp, { token: 'e'.repeat(20), originalName: 'evil.<script>' });
  assert.match(saved.storageKey, /e{20}$/);
  await storageService.delete(saved.storageKey);
});

test('path traversal in a storage key is refused', async () => {
  await assert.rejects(() => storageService.stat('../../etc/passwd').then(() => { throw new Error('should have thrown'); }), /Invalid storageKey|should have thrown/);
  assert.throws(() => storageService.getStream('../../etc/passwd'), /Invalid storageKey/);
});

test('sweepTmp removes only old files', async () => {
  const oldF = path.join(storageService.tmpDir, 'old');
  const newF = path.join(storageService.tmpDir, 'new');
  fs.writeFileSync(oldF, 'a');
  fs.writeFileSync(newF, 'b');
  const past = new Date(Date.now() - 3 * 3_600_000);
  fs.utimesSync(oldF, past, past);
  assert.equal(await storageService.sweepTmp(3_600_000), 1);
  assert.equal(fs.existsSync(oldF), false);
  assert.equal(fs.existsSync(newF), true);
});
