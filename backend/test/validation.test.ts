import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUploadOptions } from '../src/middleware/validation.js';
import { TOKEN_REGEX, generateToken } from '../src/utils/token.js';

const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);
const hours = (h: number) => new Date(NOW + h * 3_600_000).toISOString();

test('empty body is valid (defaults apply server-side)', () => {
  assert.deepEqual(parseUploadOptions({}, NOW), { ok: true, value: {} });
});

test('fileDescriptions: JSON array, cleaned (line breaks kept), at most 300 characters each', () => {
  const ok = parseUploadOptions(
    { fileDescriptions: JSON.stringify(['  Front   side ', null, '', 'Line 1\r\n\r\n\r\n\r\nLine 2\u0007']) },
    NOW,
  );
  assert.ok(ok.ok);
  assert.deepEqual(ok.value.descriptions, ['Front side', null, null, 'Line 1\n\nLine 2']);

  const allEmpty = parseUploadOptions({ fileDescriptions: JSON.stringify(['', null]) }, NOW);
  assert.ok(allEmpty.ok);
  assert.equal(allEmpty.value.descriptions, undefined); // nothing worth storing

  for (const bad of ['not json', '{"a":1}', '[1,2]', JSON.stringify(['x'.repeat(301)])]) {
    assert.equal(parseUploadOptions({ fileDescriptions: bad }, NOW).ok, false, `expected ${bad.slice(0, 20)} to be rejected`);
  }
  assert.equal(parseUploadOptions({ fileDescriptions: JSON.stringify(['x'.repeat(300)]) }, NOW).ok, true);
});

test('senderName: optional, cleaned, at most 60 characters', () => {
  const ok = parseUploadOptions({ senderName: '  Sri \t Hari\u0007  ' }, NOW);
  assert.ok(ok.ok);
  assert.equal(ok.value.senderName, 'Sri Hari'); // spaces collapsed, control characters removed
  const blank = parseUploadOptions({ senderName: '   ' }, NOW);
  assert.ok(blank.ok);
  assert.equal(blank.value.senderName, undefined); // blank = anonymous
  assert.equal(parseUploadOptions({ senderName: 'x'.repeat(61) }, NOW).ok, false);
  assert.equal(parseUploadOptions({ senderName: 'x'.repeat(60) }, NOW).ok, true);
});

test('expiresAt: must be valid, future, and within the max TTL', () => {
  assert.equal(parseUploadOptions({ expiresAt: 'nope' }, NOW).ok, false);
  assert.equal(parseUploadOptions({ expiresAt: hours(-1) }, NOW).ok, false);
  assert.equal(parseUploadOptions({ expiresAt: hours(169) }, NOW).ok, false);
  const ok = parseUploadOptions({ expiresAt: hours(24) }, NOW);
  assert.equal(ok.ok, true);
});

test('expiresInHours: relative expiry computed from the server clock', () => {
  const ok = parseUploadOptions({ expiresInHours: '168' }, NOW);
  assert.ok(ok.ok);
  assert.equal(ok.value.expiresAt?.getTime(), NOW + 168 * 3_600_000); // exactly the max is allowed
  for (const bad of ['0', '-3', '1.5', 'abc', '169']) {
    assert.equal(parseUploadOptions({ expiresInHours: bad }, NOW).ok, false, `expected ${bad} to be rejected`);
  }
  assert.equal(parseUploadOptions({ expiresInHours: '1', expiresAt: hours(2) }, NOW).ok, false); // not both
});

test('maxDownloads: integer between 1 and the cap', () => {
  assert.equal(parseUploadOptions({ maxDownloads: '0' }, NOW).ok, false);
  assert.equal(parseUploadOptions({ maxDownloads: '11' }, NOW).ok, false);
  assert.equal(parseUploadOptions({ maxDownloads: '1.5' }, NOW).ok, false);
  assert.equal(parseUploadOptions({ maxDownloads: 'abc' }, NOW).ok, false);
  const r = parseUploadOptions({ maxDownloads: '3' }, NOW);
  assert.deepEqual(r.ok && r.value.maxDownloads, 3);
});

test('burnAfterReading: forces exactly one download', () => {
  const on = parseUploadOptions({ burnAfterReading: 'true' }, NOW);
  assert.deepEqual(on.ok && [on.value.burnAfterReading, on.value.maxDownloads], [true, 1]);
  const withOne = parseUploadOptions({ burnAfterReading: '1', maxDownloads: '1' }, NOW);
  assert.equal(withOne.ok, true);
  const off = parseUploadOptions({ burnAfterReading: 'false', maxDownloads: '4' }, NOW);
  assert.deepEqual(off.ok && [off.value.burnAfterReading, off.value.maxDownloads], [undefined, 4]);
  assert.equal(parseUploadOptions({ burnAfterReading: 'true', maxDownloads: '2' }, NOW).ok, false);
  assert.equal(parseUploadOptions({ burnAfterReading: 'yes' }, NOW).ok, false);
});

test('password: optional, length-bounded', () => {
  assert.equal(parseUploadOptions({ password: 'abc' }, NOW).ok, false);
  assert.equal(parseUploadOptions({ password: 'x'.repeat(129) }, NOW).ok, false);
  const r = parseUploadOptions({ password: 'secret1' }, NOW);
  assert.equal(r.ok && r.value.password, 'secret1');
  const none = parseUploadOptions({ password: '' }, NOW);
  assert.equal(none.ok && none.value.password, undefined);
});

test('tokens: generated tokens match the validator', () => {
  for (let i = 0; i < 50; i++) assert.match(generateToken(), TOKEN_REGEX);
  assert.equal(TOKEN_REGEX.test('short'), false);
  assert.equal(TOKEN_REGEX.test('../../etc/passwd/aaa'), false);
});

test('encrypted: needs a valid encryptedManifest and keeps names and notes out of plain fields', () => {
  const manifest = 'A'.repeat(40);
  const ok = parseUploadOptions({ encrypted: 'true', encryptedManifest: manifest }, NOW);
  assert.deepEqual(ok.ok && [ok.value.encrypted, ok.value.encryptedManifest], [true, manifest]);
  assert.equal(parseUploadOptions({ encrypted: 'true' }, NOW).ok, false);
  assert.equal(parseUploadOptions({ encrypted: 'true', encryptedManifest: 'short' }, NOW).ok, false);
  assert.equal(parseUploadOptions({ encrypted: 'true', encryptedManifest: 'A'.repeat(39) + '=' }, NOW).ok, false);
  assert.equal(parseUploadOptions({ encrypted: 'true', encryptedManifest: 'A'.repeat(65537) }, NOW).ok, false);
  assert.equal(parseUploadOptions({ encrypted: 'true', encryptedManifest: manifest, senderName: 'Sri' }, NOW).ok, false);
  assert.equal(
    parseUploadOptions({ encrypted: 'true', encryptedManifest: manifest, fileDescriptions: '["note"]' }, NOW).ok,
    false,
  );
  assert.equal(parseUploadOptions({ encryptedManifest: manifest }, NOW).ok, false);
  assert.equal(parseUploadOptions({ encrypted: 'maybe' }, NOW).ok, false);
  const off = parseUploadOptions({ encrypted: 'false' }, NOW);
  assert.deepEqual(off.ok && off.value, {});
});
