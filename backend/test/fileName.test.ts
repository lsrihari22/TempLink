import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_FILE_NAME_LENGTH, fixFilenameEncoding, sanitizeFileName } from '../src/middleware/upload.js';

test('normal names are kept as they are', () => {
  for (const name of ['report.pdf', 'Holiday photo 2026.JPG', 'résumé.txt', '.env', 'notes (final).md']) {
    assert.equal(sanitizeFileName(name), name);
  }
});

test('folders and "../" are removed (only the file name is kept)', () => {
  assert.equal(sanitizeFileName('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFileName('C:\\Users\\me\\secret.docx'), 'secret.docx');
  assert.equal(sanitizeFileName('a/b/c.txt'), 'c.txt');
});

test('control characters and odd spacing are cleaned', () => {
  assert.equal(sanitizeFileName('bad\u0007na\u0000me.txt'), 'badname.txt');
  assert.equal(sanitizeFileName('  spaced   out\tname.txt  '), 'spaced out name.txt');
});

test('names that end up empty fall back to "file"', () => {
  for (const name of ['', '   ', '/', '..', '\u0001\u0002']) assert.equal(sanitizeFileName(name), 'file');
});

test('very long names are shortened but keep their extension', () => {
  const long = 'x'.repeat(400) + '.pdf';
  const result = sanitizeFileName(long);
  assert.equal(result.length, MAX_FILE_NAME_LENGTH);
  assert.ok(result.endsWith('.pdf'));
});

test('UTF-8 names that multer decoded as latin1 are repaired', () => {
  const garbled = Buffer.from('résumé.txt', 'utf8').toString('latin1');
  assert.equal(fixFilenameEncoding(garbled), 'résumé.txt');
  assert.equal(fixFilenameEncoding('plain.txt'), 'plain.txt');
});
