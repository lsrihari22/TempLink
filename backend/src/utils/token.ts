import crypto from 'node:crypto';

// 10 random bytes -> 20 hex chars (80 bits of entropy).
export const TOKEN_REGEX = /^[a-f0-9]{20}$/i;

export function generateToken(): string {
  return crypto.randomBytes(10).toString('hex');
}
