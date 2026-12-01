// Integration tests: real HTTP requests (via supertest) against the real Express app and a real
// PostgreSQL test database. They check the rules that matter most: download limits (also under
// concurrency), expiry, passwords + tickets, rate limiting, and that failed uploads leave no files.
//
// Needs TEST_DATABASE_URL (shell or backend/.env). That database is WIPED before every test, so its
// name must contain "test". Without it the suite is skipped locally and fails in CI.
import { TEST_STORAGE } from './setup.js';
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import type { Express } from 'express';
import type { PrismaClient } from '@prisma/client';

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  process.loadEnvFile(path.join(BACKEND_ROOT, '.env')); // values already set (setup.ts, shell) win
} catch {
  /* no .env (e.g. CI) */
}

const TEST_DB = process.env.TEST_DATABASE_URL?.trim();
if (!TEST_DB && process.env.CI) throw new Error('TEST_DATABASE_URL must be set in CI');
if (TEST_DB) {
  const dbName = new URL(TEST_DB).pathname.slice(1);
  if (!/test/i.test(dbName)) {
    throw new Error(`Refusing to run: test database "${dbName}" must contain "test" in its name (it gets wiped)`);
  }
  if (process.env.DATABASE_URL?.trim() === TEST_DB) {
    throw new Error('Refusing to run: TEST_DATABASE_URL is the same as DATABASE_URL');
  }
  process.env.DATABASE_URL = TEST_DB; // must happen before the app (and Prisma) is imported
}

let app: Express;
let prisma: PrismaClient;
let runCleanup: () => Promise<unknown>;
let blobExists: (storageKey: string) => Promise<boolean>;

const TEXT = 'hello world';

type UploadOptions = { name?: string; content?: string | Buffer; contentType?: string };

/** POST /api/upload with a small text file plus optional form fields. */
function upload(fields: Record<string, string> = {}, opts: UploadOptions = {}) {
  let req = request(app)
    .post('/api/upload')
    .attach('file', typeof opts.content === 'string' || opts.content === undefined ? Buffer.from(opts.content ?? TEXT) : opts.content, {
      filename: opts.name ?? 'hello.txt',
      contentType: opts.contentType ?? 'text/plain',
    });
  for (const [key, value] of Object.entries(fields)) req = req.field(key, value);
  return req;
}

async function uploadToken(fields: Record<string, string> = {}, opts: UploadOptions = {}): Promise<string> {
  const res = await upload(fields, opts);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.token;
}

const info = (token: string) => request(app).get(`/api/file/${token}/info`);
const download = (token: string, ticket?: string) =>
  request(app).get(`/api/file/${token}/download`).query(ticket ? { ticket } : {});
const unlock = (token: string, password: string) =>
  request(app).post(`/api/file/${token}/unlock`).send({ password });
const remove = (token: string, deleteKey?: unknown) =>
  request(app).delete(`/api/file/${token}`).send(deleteKey === undefined ? {} : { deleteKey });

/** Wait for something that happens asynchronously (file deletion after a response, etc.). */
async function eventually(check: () => boolean | Promise<boolean>, timeoutMs = 2000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail('condition not met in time');
}

/** Every file under the storage folder (including _tmp). */
function storedFiles(dir = TEST_STORAGE): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? storedFiles(p) : [p];
  });
}

describe('API integration', { skip: TEST_DB ? false : 'TEST_DATABASE_URL not set' }, () => {
  before(async () => {
    // Bring the test database schema up to date (same migrations as production).
    execSync('npx prisma migrate deploy', { cwd: BACKEND_ROOT, env: process.env, stdio: 'pipe' });

    app = (await import('../src/app.js')).default;
    prisma = (await import('../src/database/client.js')).prisma;
    runCleanup = (await import('../src/jobs/cleanup.js')).runOnce;
    const { storageService } = await import('../src/services/storageService.js');
    blobExists = async (key) => (await storageService.stat(key)).exists;
  });

  beforeEach(async () => {
    // Every test starts from an empty table and an empty storage folder.
    await prisma.$executeRaw`TRUNCATE TABLE "files"`;
    for (const entry of fs.readdirSync(TEST_STORAGE)) {
      const p = path.join(TEST_STORAGE, entry);
      if (entry === '_tmp') for (const f of fs.readdirSync(p)) fs.rmSync(path.join(p, f), { force: true });
      else fs.rmSync(p, { recursive: true, force: true });
    }
  });

  after(async () => {
    await prisma?.$disconnect();
  });

  it('GET /readyz reports ready when the database is reachable', async () => {
    const res = await request(app).get('/readyz');
    assert.equal(res.status, 200);
    assert.equal(res.text, 'ok');
  });

  it('GET /api/config publishes the limits', async () => {
    const res = await request(app).get('/api/config');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.maxDownloadsCap, 10);
    assert.equal(res.body.data.maxExpiryHours, 168);
    assert.equal(res.body.data.passwordMinLength, 6);
  });

  it('upload -> info -> download round trip', async () => {
    const up = await upload({ maxDownloads: '2' });
    assert.equal(up.status, 200, JSON.stringify(up.body));
    const { token, maxDownloads, passwordProtected } = up.body.data;
    assert.match(token, /^[a-f0-9]{20}$/);
    assert.equal(maxDownloads, 2);
    assert.equal(passwordProtected, false);
    assert.match(up.body.data.deleteKey, /^[A-Za-z0-9_-]{43}$/);

    const before = await info(token);
    assert.equal(before.status, 200);
    assert.equal(before.body.data.originalName, 'hello.txt');
    assert.equal(before.body.data.size, TEXT.length);
    assert.equal(before.body.data.remainingDownloads, 2);
    assert.equal(before.body.data.status, 'active');

    const dl = await download(token);
    assert.equal(dl.status, 200);
    assert.equal(dl.text, TEXT);
    assert.match(dl.headers['content-disposition'], /attachment; filename="hello\.txt"/);
    assert.equal(dl.headers['cache-control'], 'no-store');

    const afterDl = await info(token);
    assert.equal(afterDl.body.data.remainingDownloads, 1);
  });

  it('the last allowed download deletes the file', async () => {
    const token = await uploadToken({ maxDownloads: '1' });
    assert.equal((await download(token)).status, 200);

    // The route removes the blob and marks the row deleted right after the response finishes.
    await eventually(async () => (await prisma.file.findUnique({ where: { token } }))?.isDeleted === true);
    const row = await prisma.file.findUniqueOrThrow({ where: { token } });
    assert.equal(await blobExists(row.storagePath), false);

    const again = await download(token);
    assert.equal(again.status, 410);
    assert.equal(again.body.error.code, 'DELETED');
  });

  it('concurrent downloads never exceed maxDownloads', async () => {
    const token = await uploadToken({ maxDownloads: '1' });

    const results = await Promise.all(Array.from({ length: 5 }, () => download(token)));
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 410, 410, 410, 410]);

    const row = await prisma.file.findUniqueOrThrow({ where: { token } });
    assert.equal(row.downloadCount, 1);
  });

  it('expired links answer 410 EXPIRED', async () => {
    const token = await uploadToken();
    await prisma.file.update({ where: { token }, data: { expiresAt: new Date(Date.now() - 1000) } });

    const i = await info(token);
    assert.equal(i.status, 410);
    assert.equal(i.body.error.code, 'EXPIRED');

    const d = await download(token);
    assert.equal(d.status, 410);
    assert.equal(d.body.error.code, 'EXPIRED');
  });

  it('password-protected files need the password, then a ticket', async () => {
    const token = await uploadToken({ password: 'secret123' });

    // The password is stored only as a scrypt hash.
    const row = await prisma.file.findUniqueOrThrow({ where: { token } });
    assert.match(row.passwordHash ?? '', /^scrypt\$/);
    assert.ok(!row.passwordHash?.includes('secret123'));

    // Locked: name and size are hidden.
    const i = await info(token);
    assert.equal(i.status, 200);
    assert.equal(i.body.data.passwordProtected, true);
    assert.equal(i.body.data.originalName, null);
    assert.equal(i.body.data.size, null);

    const noTicket = await download(token);
    assert.equal(noTicket.status, 401);
    assert.equal(noTicket.body.error.code, 'PASSWORD_REQUIRED');

    const wrong = await unlock(token, 'not-the-password');
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error.code, 'INVALID_PASSWORD');

    const right = await unlock(token, 'secret123');
    assert.equal(right.status, 200);
    assert.equal(right.body.data.file.originalName, 'hello.txt');
    const { ticket } = right.body.data;
    assert.equal(typeof ticket, 'string');

    const dl = await download(token, ticket);
    assert.equal(dl.status, 200);
    assert.equal(dl.text, TEXT);
  });

  it('a ticket only unlocks the file it was issued for', async () => {
    const a = await uploadToken({ password: 'secret123' });
    const b = await uploadToken({ password: 'secret123' });
    const { ticket } = (await unlock(a, 'secret123')).body.data;

    const res = await download(b, ticket);
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'PASSWORD_REQUIRED');
  });

  it('password guessing is rate limited per file', async () => {
    const target = await uploadToken({ password: 'secret123' });
    const other = await uploadToken({ password: 'secret123' });

    for (let i = 0; i < 10; i++) {
      assert.equal((await unlock(target, 'wrong-guess')).status, 401);
    }
    const blocked = await unlock(target, 'secret123'); // even the right password is refused now
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error.code, 'RATE_LIMITED');

    // The limit is per file: guessing on one file doesn't lock the client out of another.
    assert.equal((await unlock(other, 'secret123')).status, 200);
  });

  it('invalid upload options are rejected and leave no file behind', async () => {
    const cases: Record<string, string>[] = [
      { maxDownloads: '999' },
      { maxDownloads: 'abc' },
      { expiresAt: new Date(Date.now() - 60_000).toISOString() },
      { expiresAt: new Date(Date.now() + 365 * 24 * 3_600_000).toISOString() },
      { password: '123' },
    ];
    for (const fields of cases) {
      const res = await upload(fields);
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(fields)}`);
      assert.equal(res.body.error.code, 'BAD_REQUEST');
    }

    assert.equal(await prisma.file.count(), 0);
    await eventually(() => storedFiles().length === 0); // the temp files are removed asynchronously
  });

  it('the uploader can delete a file early with the delete key', async () => {
    const up = await upload();
    const { token, deleteKey } = up.body.data;
    const row = await prisma.file.findUniqueOrThrow({ where: { token } });
    assert.ok(row.deleteKeyHash);
    assert.notEqual(row.deleteKeyHash, deleteKey); // only a hash is stored

    for (const bad of [undefined, '', 'x'.repeat(43)]) {
      const res = await remove(token, bad);
      assert.equal(res.status, 403, `expected 403 for ${JSON.stringify(bad)}`);
      assert.equal(res.body.error.code, 'FORBIDDEN');
    }
    assert.equal((await info(token)).status, 200); // still there after bad attempts

    const ok = await remove(token, deleteKey);
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body.data, { token, deleted: true });
    assert.equal(await blobExists(row.storagePath), false);

    const i = await info(token);
    assert.equal(i.status, 410);
    assert.equal(i.body.error.code, 'DELETED');
    assert.equal((await download(token)).status, 410);
    assert.equal((await remove(token, deleteKey)).status, 410); // deleting twice: already gone
  });

  it('a delete key only works for its own file', async () => {
    const a = (await upload()).body.data;
    const b = (await upload()).body.data;
    const res = await remove(b.token, a.deleteKey);
    assert.equal(res.status, 403);
    assert.equal((await info(b.token)).status, 200);
  });

  it('expired or used-up files can still be deleted by the uploader', async () => {
    const { token, deleteKey } = (await upload()).body.data;
    await prisma.file.update({ where: { token }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await remove(token, deleteKey)).status, 200);
  });

  it('expiresInHours sets the expiry relative to the server clock', async () => {
    const before = Date.now();
    const up = await upload({ expiresInHours: '6' });
    assert.equal(up.status, 200);
    const expires = new Date(up.body.data.expiresAt).getTime();
    assert.ok(expires >= before + 6 * 3_600_000 && expires <= Date.now() + 6 * 3_600_000);
  });

  it('upload without a file is rejected', async () => {
    const res = await request(app).post('/api/upload').field('maxDownloads', '1');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'BAD_REQUEST');
  });

  it('unknown tokens give 404 and malformed tokens give 400', async () => {
    const unknown = await info('0'.repeat(20));
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.error.code, 'NOT_FOUND');

    const malformed = await info('not-a-token');
    assert.equal(malformed.status, 400);
    assert.equal(malformed.body.error.code, 'BAD_REQUEST');
  });

  it('non-ASCII filenames survive upload and download', async () => {
    const token = await uploadToken({}, { name: 'résumé.txt' });

    const i = await info(token);
    assert.equal(i.body.data.originalName, 'résumé.txt');

    const dl = await download(token);
    assert.equal(dl.status, 200);
    // ASCII fallback for old clients + RFC 5987 UTF-8 version for modern browsers.
    assert.match(dl.headers['content-disposition'], /filename="r_sum_\.txt"/);
    assert.match(dl.headers['content-disposition'], /filename\*=UTF-8''r%C3%A9sum%C3%A9\.txt/);
  });

  it('the real file type comes from the bytes, not the browser', async () => {
    // A genuine 1x1 PNG uploaded with a wrong claimed type.
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    );
    const token = await uploadToken({}, { name: 'pixel.png', content: png, contentType: 'text/plain' });
    assert.equal((await info(token)).body.data.mimeType, 'image/png');
    const dl = await download(token);
    assert.match(dl.headers['content-type'], /^image\/png/);
  });

  it('an executable disguised as a PDF is stored with its real type', async () => {
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]); // Windows .exe header
    const up = await upload({}, { name: 'invoice.pdf', content: exe, contentType: 'application/pdf' });
    assert.equal(up.status, 200);
    assert.equal(up.body.data.file.mimeType, 'application/x-msdownload');
  });

  it('text formats (no magic bytes) keep the claimed type', async () => {
    const token = await uploadToken({}, { name: 'data.csv', content: 'a,b\n1,2\n', contentType: 'text/csv' });
    assert.equal((await info(token)).body.data.mimeType, 'text/csv');
  });

  it('cleanup job deletes expired files and their blobs', async () => {
    const token = await uploadToken();
    await prisma.file.update({ where: { token }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const { storagePath } = await prisma.file.findUniqueOrThrow({ where: { token } });
    assert.equal(await blobExists(storagePath), true);

    await runCleanup();

    const row = await prisma.file.findUniqueOrThrow({ where: { token } });
    assert.equal(row.isDeleted, true);
    assert.ok(row.deletedAt);
    assert.equal(await blobExists(storagePath), false);
  });
});
