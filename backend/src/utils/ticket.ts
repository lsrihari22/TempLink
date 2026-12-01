import crypto from 'node:crypto';
import { env } from '../env.js';

// A "ticket" proves that someone supplied the right password for one specific token.
// It is stateless: base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload)).

type Payload = { t: string; exp: number };

function b64url(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64url');
}

function sign(payloadB64: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

export function createTicket(
  token: string,
  ttlSeconds = env.TICKET_TTL_SECONDS,
  secret = env.SIGNING_SECRET,
  now = Date.now(),
): { ticket: string; expiresAt: Date } {
  const exp = now + ttlSeconds * 1000;
  const payloadB64 = b64url(JSON.stringify({ t: token, exp } satisfies Payload));
  return { ticket: `${payloadB64}.${sign(payloadB64, secret)}`, expiresAt: new Date(exp) };
}

export function verifyTicket(
  ticket: unknown,
  token: string,
  secret = env.SIGNING_SECRET,
  now = Date.now(),
): boolean {
  if (typeof ticket !== 'string' || ticket.length > 512) return false;
  const [payloadB64, sig, ...rest] = ticket.split('.');
  if (!payloadB64 || !sig || rest.length) return false;

  const expected = Buffer.from(sign(payloadB64, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return false;

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Payload;
    return payload.t === token && typeof payload.exp === 'number' && payload.exp > now;
  } catch {
    return false;
  }
}
