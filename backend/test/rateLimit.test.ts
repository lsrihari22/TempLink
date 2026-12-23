import './setup.js';
import { it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

process.env.RATE_LIMIT_API = '3';
process.env.RATE_LIMIT_STATUS = '5';

it('status polling has its own limit and does not use up the general one', async () => {
  const app = (await import('../src/app.js')).default;
  const status = () => request(app).post('/api/status').send({ tokens: [] });
  const config = () => request(app).get('/api/config');

  for (let i = 0; i < 5; i++) assert.equal((await status()).status, 200);
  const blocked = await status();
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, 'RATE_LIMITED');

  for (let i = 0; i < 3; i++) assert.equal((await config()).status, 200);
  assert.equal((await config()).status, 429);
});
