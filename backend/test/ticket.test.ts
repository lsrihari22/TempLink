import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTicket, verifyTicket } from '../src/utils/ticket.js';

const TOKEN = 'a'.repeat(20);

test('valid ticket verifies for its token', () => {
  const { ticket } = createTicket(TOKEN);
  assert.equal(verifyTicket(ticket, TOKEN), true);
});

test('ticket is bound to one token', () => {
  const { ticket } = createTicket(TOKEN);
  assert.equal(verifyTicket(ticket, 'b'.repeat(20)), false);
});

test('expired ticket is rejected', () => {
  const { ticket } = createTicket(TOKEN, 60, undefined, Date.now() - 120_000);
  assert.equal(verifyTicket(ticket, TOKEN), false);
});

test('tampered or foreign-secret tickets are rejected', () => {
  const { ticket } = createTicket(TOKEN);
  const [p, s] = ticket.split('.');
  assert.equal(verifyTicket(`${p}.${s.slice(0, -2)}xx`, TOKEN), false);
  assert.equal(verifyTicket(`${p}x.${s}`, TOKEN), false);
  const other = createTicket(TOKEN, 300, 'another-secret-another-secret-12345').ticket;
  assert.equal(verifyTicket(other, TOKEN), false);
  for (const junk of [undefined, null, 42, '', 'abc', 'a.b.c']) assert.equal(verifyTicket(junk, TOKEN), false);
});
