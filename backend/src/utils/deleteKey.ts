import crypto from 'node:crypto';

// The uploader gets a secret "delete key" so they can remove their file before it expires.
// Only its SHA-256 hash is stored. A fast hash is fine here (unlike passwords): the key is 256 random
// bits, so trying keys is hopeless no matter how fast each guess is. Passwords need slow hashes
// (scrypt) only because humans pick guessable ones.

/** 32 random bytes as base64url (43 characters, safe in URLs and JSON). */
export function generateDeleteKey(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashDeleteKey(key: string): string {
  return crypto.createHash('sha256').update(key).digest('hex');
}

/** Constant-time check of a supplied key against the stored hash. */
export function verifyDeleteKey(key: unknown, storedHash: string | null): boolean {
  if (typeof key !== 'string' || key.length === 0 || key.length > 128 || !storedHash) return false;
  const given = Buffer.from(hashDeleteKey(key), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
