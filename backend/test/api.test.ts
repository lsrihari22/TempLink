// Integration tests: real HTTP requests (via supertest) against the real Express app and a real
// PostgreSQL test database. They check the rules that matter most: download limits (also under
// concurrency, per file, and for "download all"), expiry, passwords + tickets, rate limiting,
// multi-file shares, and that failed uploads leave no files behind.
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
import { strFromU8, unzipSync } from 'fflate';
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

const ADMIN_TOKEN = 'test-admin-token-test-admin-token-0001';
process.env.ADMIN_TOKEN = ADMIN_TOKEN;
process.env.RATE_LIMIT_REPORT = '10000';

let app: Express;
let prisma: PrismaClient;
let runCleanup: () => Promise<unknown>;
let blobExists: (storageKey: string) => Promise<boolean>;

const TEXT = 'hello world';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

type FileSpec = { name?: string; content?: string | Buffer; contentType?: string };

/** POST /api/upload with one or more files (field "files") plus optional form fields. */
function upload(fields: Record<string, string> = {}, files: FileSpec | FileSpec[] = {}, field = 'files') {
  let req = request(app).post('/api/upload');
  for (const f of Array.isArray(files) ? files : [files]) {
    const content = f.content === undefined || typeof f.content === 'string' ? Buffer.from(f.content ?? TEXT) : f.content;
    req = req.attach(field, content, { filename: f.name ?? 'hello.txt', contentType: f.contentType ?? 'text/plain' });
  }
  for (const [key, value] of Object.entries(fields)) req = req.field(key, value);
  return req;
}

/** Upload with preview pictures (field "thumbnails"; file name = index of the file it belongs to). */
function uploadWithPreviews(fields: Record<string, string>, files: FileSpec[], previews: FileSpec[]) {
  let req = upload(fields, files);
  for (const p of previews) {
    req = req.attach('thumbnails', p.content as Buffer, { filename: p.name ?? '0.png', contentType: p.contentType ?? 'image/png' });
  }
  return req;
}

const thumbnail = (token: string, fileId: string, ticket?: string) =>
  request(app).get(`/api/file/${token}/thumbnails/${fileId}`).query(ticket ? { ticket } : {}).buffer(true).parse(binary);

async function uploadToken(fields: Record<string, string> = {}, files: FileSpec | FileSpec[] = {}): Promise<string> {
  const res = await upload(fields, files);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.token;
}

const THREE_FILES: FileSpec[] = [
  { name: 'notes.txt', content: 'first file' },
  { name: 'pixel.png', content: PNG, contentType: 'image/png' },
  { name: 'data.csv', content: 'a,b\n1,2\n', contentType: 'text/csv' },
];

/** Collects a binary response body (zip) into a Buffer. (At runtime `res` is Node's response stream.) */
function binary(res: unknown, cb: (err: Error | null, body: Buffer) => void) {
  const stream = res as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on('data', (c: Buffer) => chunks.push(c));
  stream.on('end', () => cb(null, Buffer.concat(chunks)));
}

const info = (token: string, ticket?: string) =>
  request(app).get(`/api/file/${token}/info`).query(ticket ? { ticket } : {});
const download = (token: string, ticket?: string) =>
  request(app).get(`/api/file/${token}/download`).query(ticket ? { ticket } : {});
const downloadOne = (token: string, fileId: string, ticket?: string) =>
  request(app).get(`/api/file/${token}/files/${fileId}/download`).query(ticket ? { ticket } : {});
const downloadZip = (token: string, ticket?: string) => download(token, ticket).buffer(true).parse(binary);
const unlock = (token: string, password: string) =>
  request(app).post(`/api/file/${token}/unlock`).send({ password });
const remove = (token: string, deleteKey?: unknown) =>
  request(app).delete(`/api/file/${token}`).send(deleteKey === undefined ? {} : { deleteKey });

/** Zip bytes → { "name.ext": "text content" } */
function zipContents(body: Buffer): Record<string, string> {
  return Object.fromEntries(Object.entries(unzipSync(new Uint8Array(body))).map(([n, b]) => [n, strFromU8(b)]));
}

/**
 * Wait for something that happens asynchronously (file deletion after a response, etc.). Returns as soon as
 * it is true; the generous limit is for slow CI machines (backend and frontend tests share 2 CPU cores there).
 */
async function eventually(check: () => boolean | Promise<boolean>, timeoutMs = 10_000) {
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
    // Every test starts from empty tables and an empty storage folder.
    await prisma.$executeRaw`TRUNCATE TABLE "shares" CASCADE`;
    for (const entry of fs.readdirSync(TEST_STORAGE)) {
      const p = path.join(TEST_STORAGE, entry);
      if (entry === '_tmp') for (const f of fs.readdirSync(p)) fs.rmSync(path.join(p, f), { force: true });
      else fs.rmSync(p, { recursive: true, force: true });
    }
  });

  after(async () => {
    await prisma?.$disconnect();
  });

  const shareFiles = (token: string) =>
    prisma.shareFile.findMany({ where: { share: { token } }, orderBy: { position: 'asc' } });

  // ---------------------------------------------------------------- basics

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
    assert.equal(res.body.data.maxFiles, 10);
    assert.equal(res.body.data.maxTotalSizeBytes, 1024 * 1024); // set to 1 MB in test/setup.ts
  });

  it('upload -> info -> download round trip (one file)', async () => {
    const up = await upload({ maxDownloads: '2' });
    assert.equal(up.status, 200, JSON.stringify(up.body));
    const { token, maxDownloads, passwordProtected, files, totalSize } = up.body.data;
    assert.match(token, /^[a-f0-9]{20}$/);
    assert.equal(maxDownloads, 2);
    assert.equal(passwordProtected, false);
    assert.match(up.body.data.deleteKey, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(files.length, 1);
    assert.equal(files[0].originalName, 'hello.txt');
    assert.equal(totalSize, TEXT.length);

    const before = await info(token);
    assert.equal(before.status, 200);
    assert.equal(before.body.data.fileCount, 1);
    assert.equal(before.body.data.files[0].originalName, 'hello.txt');
    assert.equal(before.body.data.files[0].size, TEXT.length);
    assert.equal(before.body.data.files[0].remainingDownloads, 2);
    assert.equal(before.body.data.status, 'active');

    const dl = await download(token); // single-file share: /download is the file itself
    assert.equal(dl.status, 200);
    assert.equal(dl.text, TEXT);
    assert.match(dl.headers['content-disposition'], /attachment; filename="hello\.txt"/);
    assert.equal(dl.headers['cache-control'], 'no-store');

    const afterDl = await info(token);
    assert.equal(afterDl.body.data.files[0].remainingDownloads, 1);
  });

  it('the legacy single "file" field still works', async () => {
    const res = await upload({}, { name: 'old-client.txt' }, 'file');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.files[0].originalName, 'old-client.txt');
  });

  it('the last allowed download retires the share (and says why: limit reached)', async () => {
    const token = await uploadToken({ maxDownloads: '1' });
    assert.equal((await download(token)).status, 200);

    // The route removes the blob and marks the share deleted right after the response finishes.
    await eventually(async () => (await prisma.share.findUnique({ where: { token } }))?.isDeleted === true);
    const [file] = await shareFiles(token);
    assert.equal(await blobExists(file.storagePath), false);

    const again = await download(token);
    assert.equal(again.status, 410);
    assert.equal(again.body.error.code, 'LIMIT_REACHED'); // the reason, not just "deleted"
  });

  // ---------------------------------------------------------------- previews

  it('preview pictures are stored per file and served without spending a download', async () => {
    const up = await uploadWithPreviews({ maxDownloads: '1' }, THREE_FILES, [{ name: '1.png', content: PNG }]);
    assert.equal(up.status, 200, JSON.stringify(up.body));
    const { token, files } = up.body.data;
    assert.deepEqual(files.map((f: { hasPreview: boolean }) => f.hasPreview), [false, true, false]);

    const details = (await info(token)).body.data.files;
    assert.deepEqual(details.map((f: { hasPreview: boolean }) => f.hasPreview), [false, true, false]);

    for (let i = 0; i < 3; i++) {
      const pic = await thumbnail(token, files[1].id);
      assert.equal(pic.status, 200);
      assert.equal(pic.headers['content-type'], 'image/png');
      assert.ok(Buffer.from(pic.body).equals(PNG));
    }
    assert.equal((await info(token)).body.data.files[1].remainingDownloads, 1); // still unused
    assert.equal((await thumbnail(token, files[0].id)).status, 404); // no preview for that one

    // Once the file is used up, its preview goes too (blob deleted).
    assert.equal((await downloadOne(token, files[1].id)).status, 200);
    await eventually(async () => (await thumbnail(token, files[1].id)).status === 404);
    const [, pixel] = await shareFiles(token);
    await eventually(async () => !(await blobExists(pixel.thumbnailPath!)));
  });

  it('a password-protected preview needs the unlock ticket', async () => {
    const up = await uploadWithPreviews({ password: 'secret123' }, [THREE_FILES[1]], [{ name: '0.png', content: PNG }]);
    const { token, files } = up.body.data;
    assert.equal((await thumbnail(token, files[0].id)).status, 401);
    const { ticket } = (await unlock(token, 'secret123')).body.data;
    assert.equal((await thumbnail(token, files[0].id, ticket)).status, 200);
  });

  it('bad preview pictures are rejected and leave nothing behind', async () => {
    const cases: [string, FileSpec][] = [
      ['index out of range', { name: '3.png', content: PNG }],
      ['not a number', { name: 'cat.png', content: PNG }],
      ['not really an image', { name: '0.png', content: Buffer.from('<script>alert(1)</script>') }],
      ['too large', { name: '0.png', content: Buffer.concat([PNG, Buffer.alloc(300 * 1024)]) }],
    ];
    for (const [why, preview] of cases) {
      const res = await uploadWithPreviews({}, THREE_FILES, [preview]);
      assert.equal(res.status, 400, why);
      assert.equal(res.body.error.code, 'INVALID_FILE', why);
    }
    const twice = await uploadWithPreviews({}, THREE_FILES, [
      { name: '0.png', content: PNG },
      { name: '0.png', content: PNG },
    ]);
    assert.equal(twice.status, 400);
    const wrongType = await uploadWithPreviews({}, THREE_FILES, [{ name: '0.gif', content: PNG, contentType: 'image/gif' }]);
    assert.equal(wrongType.status, 400);

    await eventually(() => storedFiles().length === 0); // tmp files removed too
  });

  it('burn-after-reading links never get previews', async () => {
    const up = await uploadWithPreviews({ burnAfterReading: 'true' }, [THREE_FILES[1]], [{ name: '0.png', content: PNG }]);
    assert.equal(up.status, 200);
    assert.equal(up.body.data.files[0].hasPreview, false);
    assert.equal((await thumbnail(up.body.data.token, up.body.data.files[0].id)).status, 404);
    await eventually(() => storedFiles().length === 1); // just the file; the sent preview was discarded
  });

  it('deleting a share or the cleanup job also removes preview pictures', async () => {
    const a = await uploadWithPreviews({}, [THREE_FILES[1]], [{ name: '0.png', content: PNG }]);
    assert.equal((await remove(a.body.data.token, a.body.data.deleteKey)).status, 200);

    const b = await uploadWithPreviews({ expiresInHours: '1' }, [THREE_FILES[1]], [{ name: '0.png', content: PNG }]);
    await prisma.share.update({ where: { token: b.body.data.token }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await runCleanup();

    assert.deepEqual(storedFiles().filter((f) => !f.includes('_tmp')), []);
  });

  // ---------------------------------------------------------------- burn after reading

  it('burn after reading: one download, then the link and its file are gone at once', async () => {
    const up = await upload({ burnAfterReading: 'true' });
    assert.equal(up.status, 200, JSON.stringify(up.body));
    const { token } = up.body.data;
    assert.equal(up.body.data.burnAfterReading, true);
    assert.equal(up.body.data.maxDownloads, 1); // forced

    const before = await info(token);
    assert.equal(before.body.data.burnAfterReading, true); // the download page warns the recipient
    assert.equal((await info(token)).status, 200); // looking at the page does NOT burn it

    const dl = await download(token);
    assert.equal(dl.status, 200);
    assert.equal(dl.text, TEXT);

    await eventually(async () => (await prisma.share.findUnique({ where: { token } }))?.isDeleted === true);
    const [file] = await shareFiles(token);
    assert.equal(await blobExists(file.storagePath), false);

    for (const res of [await download(token), await info(token)]) {
      assert.equal(res.status, 410);
      assert.equal(res.body.error.code, 'BURNED');
    }
    const status = await request(app).post('/api/status').send({ tokens: [token] });
    assert.equal(status.body.data.shares[0].status, 'burned'); // the uploader's "My links" says why
  });

  it('burn after reading with several files: only "download all", and it takes everything', async () => {
    const up = await upload({ burnAfterReading: 'true' }, THREE_FILES);
    const { token, files } = up.body.data;

    const single = await downloadOne(token, files[0].id);
    assert.equal(single.status, 400); // picking one file would burn the others unseen
    assert.match(single.body.error.message, /Download all/);

    const zip = await downloadZip(token);
    assert.equal(zip.status, 200);
    assert.deepEqual(Object.keys(zipContents(zip.body)).sort(), ['data.csv', 'notes.txt', 'pixel.png']);

    await eventually(async () => (await prisma.share.findUnique({ where: { token } }))?.isDeleted === true);
    for (const f of await shareFiles(token)) assert.equal(await blobExists(f.storagePath), false);
    const again = await download(token);
    assert.equal(again.status, 410);
    assert.equal(again.body.error.code, 'BURNED');
  });

  it('burn after reading: of two people clicking at the same time, only one gets the file', async () => {
    const token = await uploadToken({ burnAfterReading: 'true' });
    const results = await Promise.all([download(token), download(token), download(token)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 410, 410]);
    assert.ok(results.filter((r) => r.status === 410).every((r) => r.body.error.code === 'BURNED'));
  });

  it('burn after reading rejects conflicting options', async () => {
    const res = await upload({ burnAfterReading: 'true', maxDownloads: '3' });
    assert.equal(res.status, 400);
    assert.match(res.body.error.message, /exactly one download/);
    assert.equal((await upload({ burnAfterReading: 'maybe' })).status, 400);
    assert.deepEqual(storedFiles().filter((f) => !f.includes('_tmp')), []);
  });

  it('a burn link the uploader deleted before anyone downloaded it says DELETED, not BURNED', async () => {
    const up = await upload({ burnAfterReading: 'true' });
    assert.equal((await remove(up.body.data.token, up.body.data.deleteKey)).status, 200);
    assert.equal((await info(up.body.data.token)).body.error.code, 'DELETED');
  });

  it('concurrent downloads never exceed maxDownloads', async () => {
    const token = await uploadToken({ maxDownloads: '1' });

    const results = await Promise.all(Array.from({ length: 5 }, () => download(token)));
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 410, 410, 410, 410]);

    const [file] = await shareFiles(token);
    assert.equal(file.downloadCount, 1);
  });

  it('the counting guard itself: 10 simultaneous claims, limit 3 → exactly 3 succeed', async () => {
    // Straight at the SQL (no streaming, no blob deletion that could hide a broken guard).
    const { consumeFiles } = await import('../src/services/fileService.js');
    const up = await upload({ maxDownloads: '3' }, THREE_FILES.slice(0, 1));
    const { token, files } = up.body.data;
    const claims = await Promise.all(Array.from({ length: 10 }, () => consumeFiles(token, [files[0].id])));
    assert.equal(claims.filter((ids) => ids.length === 1).length, 3);
    assert.equal((await shareFiles(token))[0].downloadCount, 3);
  });

  it('expired links answer 410 EXPIRED', async () => {
    const token = await uploadToken();
    await prisma.share.update({ where: { token }, data: { expiresAt: new Date(Date.now() - 1000) } });

    const i = await info(token);
    assert.equal(i.status, 410);
    assert.equal(i.body.error.code, 'EXPIRED');

    const d = await download(token);
    assert.equal(d.status, 410);
    assert.equal(d.body.error.code, 'EXPIRED');
  });

  // ---------------------------------------------------------------- multi-file shares

  it('several files of different types go behind one link', async () => {
    const res = await upload({ maxDownloads: '2' }, THREE_FILES);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { token, files, totalSize } = res.body.data;
    assert.deepEqual(
      files.map((f: { originalName: string; mimeType: string }) => [f.originalName, f.mimeType]),
      [
        ['notes.txt', 'text/plain'],
        ['pixel.png', 'image/png'],
        ['data.csv', 'text/csv'],
      ],
    );
    assert.equal(totalSize, 'first file'.length + PNG.length + 'a,b\n1,2\n'.length);

    // One share row, three file rows, three distinct blobs on disk.
    assert.equal(await prisma.share.count(), 1);
    const rows = await shareFiles(token);
    assert.equal(rows.length, 3);
    assert.equal(new Set(rows.map((r) => r.storagePath)).size, 3);
    for (const r of rows) assert.equal(await blobExists(r.storagePath), true);

    const i = await info(token);
    assert.equal(i.body.data.fileCount, 3);
    assert.deepEqual(
      i.body.data.files.map((f: { remainingDownloads: number }) => f.remainingDownloads),
      [2, 2, 2],
    );
  });

  it('each file can be downloaded on its own, and only its own counter changes', async () => {
    const up = await upload({ maxDownloads: '2' }, THREE_FILES);
    const { token, files } = up.body.data;

    const res = await downloadOne(token, files[2].id);
    assert.equal(res.status, 200);
    assert.equal(res.text, 'a,b\n1,2\n');
    assert.match(res.headers['content-disposition'], /filename="data\.csv"/);

    const i = await info(token);
    assert.deepEqual(
      i.body.data.files.map((f: { remainingDownloads: number }) => f.remainingDownloads),
      [2, 2, 1],
    );
  });

  it('"download all" returns a zip of every file and counts once per file', async () => {
    const up = await upload({ maxDownloads: '2' }, THREE_FILES);
    const { token } = up.body.data;

    const res = await downloadZip(token);
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'application/zip');
    assert.match(res.headers['content-disposition'], /filename="templink-[a-f0-9]{8}\.zip"/);
    const contents = zipContents(res.body);
    assert.deepEqual(Object.keys(contents).sort(), ['data.csv', 'notes.txt', 'pixel.png']);
    assert.equal(contents['notes.txt'], 'first file');
    assert.equal(contents['data.csv'], 'a,b\n1,2\n');

    const rows = await shareFiles(token);
    assert.deepEqual(
      rows.map((r) => r.downloadCount),
      [1, 1, 1],
    );
  });

  it('"download all" skips used-up files; the link dies when every file is used up', async () => {
    const up = await upload({ maxDownloads: '1' }, THREE_FILES);
    const { token, files } = up.body.data;

    assert.equal((await downloadOne(token, files[0].id)).status, 200); // notes.txt used up
    const again = await downloadOne(token, files[0].id);
    assert.equal(again.status, 410);
    assert.equal(again.body.error.code, 'LIMIT_REACHED');
    assert.equal((await info(token)).status, 200); // share still active: two files left

    const zip = await downloadZip(token);
    assert.equal(zip.status, 200);
    assert.deepEqual(Object.keys(zipContents(zip.body)).sort(), ['data.csv', 'pixel.png']);

    // Every file is used up now: the share is retired and all blobs removed.
    await eventually(async () => (await prisma.share.findUnique({ where: { token } }))?.isDeleted === true);
    for (const r of await shareFiles(token)) assert.equal(await blobExists(r.storagePath), false);
    assert.equal((await info(token)).status, 410);
    assert.equal((await download(token)).status, 410);
  });

  it('concurrent "download all" requests never exceed the limit', async () => {
    const token = await uploadToken({ maxDownloads: '1' }, THREE_FILES.slice(0, 2));
    const results = await Promise.all(Array.from({ length: 4 }, () => downloadZip(token)));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 410, 410, 410]);
    assert.deepEqual(
      (await shareFiles(token)).map((r) => r.downloadCount),
      [1, 1],
    );
  });

  it('duplicate names are made unique inside the zip', async () => {
    const token = await uploadToken({}, [
      { name: 'report.txt', content: 'one' },
      { name: 'report.txt', content: 'two' },
      { name: 'REPORT.txt', content: 'three' },
    ]);
    const contents = zipContents((await downloadZip(token)).body);
    assert.deepEqual(contents, { 'report.txt': 'one', 'report (2).txt': 'two', 'REPORT (3).txt': 'three' });
  });

  it('a file id from another share is not found', async () => {
    const a = (await upload({}, THREE_FILES)).body.data;
    const b = (await upload({}, THREE_FILES)).body.data;
    const res = await downloadOne(a.token, b.files[0].id);
    assert.equal(res.status, 404);
  });

  it('too many files are rejected and nothing is stored', async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => ({ name: `f${i}.txt`, content: `file ${i}` }));
    const res = await upload({}, eleven);
    assert.equal(res.status, 400);
    assert.match(res.body.error.message, /too many files \(max 10\)/i);
    assert.equal(await prisma.share.count(), 0);
    await eventually(() => storedFiles().length === 0);
  });

  it('the combined size limit applies to all files together', async () => {
    const big = Buffer.alloc(600 * 1024, 1); // 2 x 600 KB > 1 MB total (each file alone is fine)
    const res = await upload({}, [
      { name: 'a.bin', content: big, contentType: 'application/octet-stream' },
      { name: 'b.bin', content: big, contentType: 'application/octet-stream' },
    ]);
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_FILE');
    assert.match(res.body.error.message, /too large together/);
    assert.equal(await prisma.share.count(), 0);
    await eventually(() => storedFiles().length === 0);
  });

  it('the server-wide storage cap refuses uploads once full, and frees up as links end', async () => {
    const mb900 = { content: Buffer.alloc(900 * 1024, 1), contentType: 'application/octet-stream' };
    const first = await uploadToken({ maxDownloads: '1' }, { name: 'a.bin', ...mb900 });
    await uploadToken({}, { name: 'b.bin', ...mb900 }); // 1.8 MB of 2 MB stored

    const full = await upload({}, { name: 'c.bin', ...mb900 });
    assert.equal(full.status, 507);
    assert.equal(full.body.error.code, 'STORAGE_FULL');
    assert.equal(await prisma.share.count(), 2);
    await eventually(() => storedFiles().length === 2); // only the two earlier files; the rejected one is gone

    // A used-up file no longer counts: its space is free again.
    assert.equal((await download(first)).status, 200);
    const again = await upload({}, { name: 'c.bin', ...mb900 });
    assert.equal(again.status, 200);
  });

  // ---------------------------------------------------------------- live status (My links)

  it('POST /api/status reports several shares at once, without file names', async () => {
    const a = (await upload({ maxDownloads: '2' }, THREE_FILES)).body.data;
    const b = (await upload({ password: 'secret123' })).body.data;
    const unknown = '0'.repeat(20);
    assert.equal((await downloadOne(a.token, a.files[1].id)).status, 200);

    const res = await request(app).post('/api/status').send({ tokens: [a.token, b.token, unknown, a.token] });
    assert.equal(res.status, 200);
    const [sa, sb, su, ...rest] = res.body.data.shares;
    assert.equal(rest.length, 0); // duplicates collapsed
    assert.equal(sa.status, 'active');
    assert.equal(sa.maxDownloads, 2);
    assert.deepEqual(sa.downloads, { [a.files[0].id]: 0, [a.files[1].id]: 1, [a.files[2].id]: 0 });
    assert.equal(sb.status, 'active');
    assert.equal(su.status, 'missing');
    assert.ok(!JSON.stringify(res.body).includes('notes.txt')); // no names leak (b is password protected)

    await remove(a.token, a.deleteKey);
    const after = await request(app).post('/api/status').send({ tokens: [a.token] });
    assert.equal(after.body.data.shares[0].status, 'deleted');
  });

  it('POST /api/status validates its input', async () => {
    const tooMany = Array.from({ length: 51 }, (_, i) => i.toString(16).padStart(20, '0'));
    for (const body of [{}, { tokens: 'abc' }, { tokens: ['not-a-token'] }, { tokens: tooMany }]) {
      const res = await request(app).post('/api/status').send(body);
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(body).slice(0, 40)}`);
    }
    assert.equal((await request(app).post('/api/status').send({ tokens: [] })).status, 200);
  });

  // ---------------------------------------------------------------- passwords

  it('password-protected shares need the password, then a ticket', async () => {
    const token = await uploadToken({ password: 'secret123', maxDownloads: '3' }, THREE_FILES);

    // The password is stored only as a scrypt hash.
    const row = await prisma.share.findUniqueOrThrow({ where: { token } });
    assert.match(row.passwordHash ?? '', /^scrypt\$/);
    assert.ok(!row.passwordHash?.includes('secret123'));

    // Locked: names and sizes are hidden, only the count is shown.
    const i = await info(token);
    assert.equal(i.status, 200);
    assert.equal(i.body.data.passwordProtected, true);
    assert.deepEqual(i.body.data.files, []);
    assert.equal(i.body.data.fileCount, 3);
    assert.equal(i.body.data.totalSize, null);

    const noTicket = await download(token);
    assert.equal(noTicket.status, 401);
    assert.equal(noTicket.body.error.code, 'PASSWORD_REQUIRED');

    const wrong = await unlock(token, 'not-the-password');
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error.code, 'INVALID_PASSWORD');

    const right = await unlock(token, 'secret123');
    assert.equal(right.status, 200);
    const { ticket, share } = right.body.data;
    assert.equal(typeof ticket, 'string');
    assert.equal(share.files.length, 3);
    assert.equal(share.files[0].originalName, 'notes.txt');

    assert.equal((await downloadOne(token, share.files[0].id)).status, 401); // per-file needs the ticket too
    const one = await downloadOne(token, share.files[0].id, ticket);
    assert.equal(one.status, 200);
    assert.equal(one.text, 'first file');
    assert.equal((await downloadZip(token, ticket)).status, 200);

    // With the ticket, /info shows the details again – with fresh counts.
    const unlockedInfo = await info(token, ticket);
    assert.equal(unlockedInfo.body.data.files.length, 3);
    assert.equal(unlockedInfo.body.data.files[0].downloadCount, 2); // per-file + zip
    assert.deepEqual((await info(token, 'forged.ticket')).body.data.files, []); // a bad ticket shows nothing
  });

  it('a ticket only unlocks the share it was issued for', async () => {
    const a = await uploadToken({ password: 'secret123' });
    const b = await uploadToken({ password: 'secret123' });
    const { ticket } = (await unlock(a, 'secret123')).body.data;

    const res = await download(b, ticket);
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'PASSWORD_REQUIRED');
  });

  it('password guessing is rate limited per share', async () => {
    const target = await uploadToken({ password: 'secret123' });
    const other = await uploadToken({ password: 'secret123' });

    for (let i = 0; i < 10; i++) {
      assert.equal((await unlock(target, 'wrong-guess')).status, 401);
    }
    const blocked = await unlock(target, 'secret123'); // even the right password is refused now
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error.code, 'RATE_LIMITED');

    // The limit is per share: guessing on one doesn't lock the client out of another.
    assert.equal((await unlock(other, 'secret123')).status, 200);
  });

  // ---------------------------------------------------------------- validation

  it('invalid upload options are rejected and leave no file behind', async () => {
    const cases: Record<string, string>[] = [
      { maxDownloads: '999' },
      { maxDownloads: 'abc' },
      { expiresAt: new Date(Date.now() - 60_000).toISOString() },
      { expiresAt: new Date(Date.now() + 365 * 24 * 3_600_000).toISOString() },
      { password: '123' },
    ];
    for (const fields of cases) {
      const res = await upload(fields, THREE_FILES);
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(fields)}`);
      assert.equal(res.body.error.code, 'BAD_REQUEST');
    }

    assert.equal(await prisma.share.count(), 0);
    await eventually(() => storedFiles().length === 0); // the temp files are removed asynchronously
  });

  it('per-file descriptions are stored and shown (hidden until unlocked, like file names)', async () => {
    const descriptions = JSON.stringify(['Notes from the meeting', null, 'Signed copy\nPlease print']);
    const up = await upload({ fileDescriptions: descriptions, maxDownloads: '2' }, THREE_FILES);
    assert.equal(up.status, 200, JSON.stringify(up.body));
    assert.deepEqual(
      up.body.data.files.map((f: { description: string | null }) => f.description),
      ['Notes from the meeting', null, 'Signed copy\nPlease print'],
    );
    const i = await info(up.body.data.token);
    assert.deepEqual(
      i.body.data.files.map((f: { description: string | null }) => f.description),
      ['Notes from the meeting', null, 'Signed copy\nPlease print'],
    );

    // Password-protected: descriptions are part of the hidden file details until unlocked.
    const locked = await upload({ fileDescriptions: JSON.stringify(['secret plan']), password: 'secret123' });
    const lockedInfo = await info(locked.body.data.token);
    assert.ok(!JSON.stringify(lockedInfo.body).includes('secret plan'));
    const { ticket } = (await unlock(locked.body.data.token, 'secret123')).body.data;
    assert.equal((await info(locked.body.data.token, ticket)).body.data.files[0].description, 'secret plan');
  });

  it('invalid descriptions are rejected and leave no files behind', async () => {
    const cases = [
      { fileDescriptions: 'not json' },
      { fileDescriptions: JSON.stringify(['x'.repeat(301)]) },
      { fileDescriptions: JSON.stringify(['a', 'b']) }, // two descriptions for one file
    ];
    for (const fields of cases) {
      const res = await upload(fields);
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(fields).slice(0, 40)}`);
    }
    assert.equal(await prisma.share.count(), 0);
    await eventually(() => storedFiles().length === 0);
  });

  it('the sender name is stored and shown to recipients (also before unlocking)', async () => {
    const up = await upload({ senderName: '  Sri  Hari ', password: 'secret123' });
    assert.equal(up.status, 200);
    assert.equal(up.body.data.senderName, 'Sri Hari');

    const locked = await info(up.body.data.token);
    assert.deepEqual(locked.body.data.files, []); // file details hidden…
    assert.equal(locked.body.data.senderName, 'Sri Hari'); // …but you can see who sent it

    const anonymous = await upload();
    assert.equal(anonymous.body.data.senderName, null);
    assert.equal((await info(anonymous.body.data.token)).body.data.senderName, null);

    const tooLong = await upload({ senderName: 'x'.repeat(61) });
    assert.equal(tooLong.status, 400);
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

  it('client-chosen names are cleaned: folders are stripped', async () => {
    const res = await upload({}, { name: '../../secret/my renamed file.txt' });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.files[0].originalName, 'my renamed file.txt');
    const dl = await download(res.body.data.token);
    assert.match(dl.headers['content-disposition'], /filename="my renamed file\.txt"/);
  });

  it('a malformed upload is a client error (400), not a server error', async () => {
    // A control character in a part header makes the multipart parser reject the whole request.
    const res = await upload({}, { name: 'bad\u0007name.txt' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'BAD_REQUEST');
    await eventually(() => storedFiles().length === 0);
  });

  it('non-ASCII filenames survive upload and download', async () => {
    const token = await uploadToken({}, { name: 'résumé.txt' });

    const i = await info(token);
    assert.equal(i.body.data.files[0].originalName, 'résumé.txt');

    const dl = await download(token);
    assert.equal(dl.status, 200);
    // ASCII fallback for old clients + RFC 5987 UTF-8 version for modern browsers.
    assert.match(dl.headers['content-disposition'], /filename="r_sum_\.txt"/);
    assert.match(dl.headers['content-disposition'], /filename\*=UTF-8''r%C3%A9sum%C3%A9\.txt/);
  });

  // ---------------------------------------------------------------- early delete

  it('the uploader can delete a share early with the delete key', async () => {
    const up = await upload({}, THREE_FILES);
    const { token, deleteKey } = up.body.data;
    const row = await prisma.share.findUniqueOrThrow({ where: { token } });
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
    for (const f of await shareFiles(token)) assert.equal(await blobExists(f.storagePath), false); // every file

    const i = await info(token);
    assert.equal(i.status, 410);
    assert.equal(i.body.error.code, 'DELETED');
    assert.equal((await download(token)).status, 410);
    assert.equal((await remove(token, deleteKey)).status, 410); // deleting twice: already gone
  });

  it('a delete key only works for its own share', async () => {
    const a = (await upload()).body.data;
    const b = (await upload()).body.data;
    const res = await remove(b.token, a.deleteKey);
    assert.equal(res.status, 403);
    assert.equal((await info(b.token)).status, 200);
  });

  it('expired or used-up shares can still be deleted by the uploader', async () => {
    const { token, deleteKey } = (await upload()).body.data;
    await prisma.share.update({ where: { token }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await remove(token, deleteKey)).status, 200);
  });

  // ---------------------------------------------------------------- file types

  it('the real file type comes from the bytes, not the browser', async () => {
    const token = await uploadToken({}, { name: 'pixel.png', content: PNG, contentType: 'text/plain' });
    assert.equal((await info(token)).body.data.files[0].mimeType, 'image/png');
    const dl = await download(token);
    assert.match(dl.headers['content-type'], /^image\/png/);
  });

  it('an executable disguised as a PDF is stored with its real type', async () => {
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]); // Windows .exe header
    const up = await upload({}, { name: 'invoice.pdf', content: exe, contentType: 'application/pdf' });
    assert.equal(up.status, 200);
    assert.equal(up.body.data.files[0].mimeType, 'application/x-msdownload');
  });

  it('text formats (no magic bytes) keep the claimed type', async () => {
    const token = await uploadToken({}, { name: 'data.csv', content: 'a,b\n1,2\n', contentType: 'text/csv' });
    assert.equal((await info(token)).body.data.files[0].mimeType, 'text/csv');
  });

  // ---------------------------------------------------------------- end-to-end encrypted shares

  const MANIFEST = 'M'.repeat(64);
  const SEALED_A = Buffer.concat([Buffer.alloc(28, 7), Buffer.from('sealed-a')]);
  const SEALED_B = Buffer.concat([Buffer.alloc(28, 9), Buffer.from('sealed-b')]);
  const sealedFiles = (): FileSpec[] => [
    { name: '0.bin', content: SEALED_A, contentType: 'application/octet-stream' },
    { name: '1.bin', content: SEALED_B, contentType: 'application/octet-stream' },
  ];

  it('encrypted upload: the server stores neutral names, no type and the sealed manifest', async () => {
    const res = await upload({ encrypted: 'true', encryptedManifest: MANIFEST }, sealedFiles());
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.encrypted, true);
    assert.deepEqual(
      res.body.data.files.map((f: { originalName: string; mimeType: string }) => [f.originalName, f.mimeType]),
      [
        ['file-1.bin', 'application/octet-stream'],
        ['file-2.bin', 'application/octet-stream'],
      ],
    );
    const shown = await info(res.body.data.token);
    assert.equal(shown.body.data.encrypted, true);
    assert.equal(shown.body.data.encryptedManifest, MANIFEST);
    assert.equal(shown.body.data.senderName, null);
  });

  it('plain uploads report encrypted: false and no manifest', async () => {
    const token = await uploadToken();
    const shown = await info(token);
    assert.equal(shown.body.data.encrypted, false);
    assert.equal(shown.body.data.encryptedManifest, null);
  });

  it('encrypted downloads return the sealed bytes; "download all" zips them under the neutral names', async () => {
    const token = (await upload({ encrypted: 'true', encryptedManifest: MANIFEST, maxDownloads: '2' }, sealedFiles())).body.data.token;
    const files = await shareFiles(token);
    const one = await downloadOne(token, files[1].id).buffer(true).parse(binary);
    assert.equal(one.status, 200);
    assert.deepEqual(one.body, SEALED_B);
    const zip = await downloadZip(token);
    assert.equal(zip.status, 200);
    const entries = unzipSync(new Uint8Array(zip.body));
    assert.deepEqual(Object.keys(entries).sort(), ['file-1.bin', 'file-2.bin']);
    assert.deepEqual(Buffer.from(entries['file-1.bin']), SEALED_A);
  });

  it('a password-protected encrypted share hides its manifest until unlocked', async () => {
    const token = (await upload({ encrypted: 'true', encryptedManifest: MANIFEST, password: 'secret1' }, sealedFiles())).body
      .data.token;
    const locked = await info(token);
    assert.equal(locked.body.data.encrypted, true);
    assert.equal(locked.body.data.encryptedManifest, null);
    const ticket = (await unlock(token, 'secret1')).body.data.ticket;
    assert.equal((await info(token, ticket)).body.data.encryptedManifest, MANIFEST);
  });

  it('encrypted previews are stored without an image check but still size-limited', async () => {
    const sealedPreview = { name: '0.bin', content: Buffer.alloc(300, 3), contentType: 'application/octet-stream' };
    const ok = await uploadWithPreviews({ encrypted: 'true', encryptedManifest: MANIFEST }, sealedFiles(), [sealedPreview]);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(
      ok.body.data.files.map((f: { hasPreview: boolean }) => f.hasPreview),
      [true, false],
    );
    const files = await shareFiles(ok.body.data.token);
    const pic = await thumbnail(ok.body.data.token, files[0].id);
    assert.equal(pic.status, 200);
    assert.equal(pic.headers['content-type'], 'application/octet-stream');
    assert.deepEqual(pic.body, Buffer.alloc(300, 3));

    const tooBig = { name: '0.bin', content: Buffer.alloc(256 * 1024 + 29, 3), contentType: 'application/octet-stream' };
    const refused = await uploadWithPreviews({ encrypted: 'true', encryptedManifest: MANIFEST }, sealedFiles(), [tooBig]);
    assert.equal(refused.status, 400);
    assert.equal(await prisma.share.count(), 1);
  });

  it('plain uploads still reject a preview that is not a real image', async () => {
    const fake = { name: '0.bin', content: Buffer.alloc(300, 3), contentType: 'application/octet-stream' };
    const res = await uploadWithPreviews({}, [{ name: 'a.txt', content: 'hi' }], [fake]);
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_FILE');
  });

  it('encrypted uploads refuse a plain sender name', async () => {
    const res = await upload({ encrypted: 'true', encryptedManifest: MANIFEST, senderName: 'Sri' }, sealedFiles());
    assert.equal(res.status, 400);
    assert.equal(await prisma.share.count(), 0);
    await eventually(() => storedFiles().length === 0);
  });

  // ---------------------------------------------------------------- cleanup job

  it('a share removed after expiring still reports EXPIRED; a deleted one reports DELETED', async () => {
    const expired = await uploadToken();
    await prisma.share.update({ where: { token: expired }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await runCleanup(); // marks it deleted
    const e = await info(expired);
    assert.equal(e.status, 410);
    assert.equal(e.body.error.code, 'EXPIRED');

    const up = (await upload()).body.data;
    await remove(up.token, up.deleteKey);
    assert.equal((await info(up.token)).body.error.code, 'DELETED');
  });

  it('cleanup job deletes expired shares and all their blobs', async () => {
    const token = await uploadToken({}, THREE_FILES);
    await prisma.share.update({ where: { token }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const rows = await shareFiles(token);
    for (const r of rows) assert.equal(await blobExists(r.storagePath), true);

    await runCleanup();

    const row = await prisma.share.findUniqueOrThrow({ where: { token } });
    assert.equal(row.isDeleted, true);
    assert.ok(row.deletedAt);
    for (const r of rows) assert.equal(await blobExists(r.storagePath), false);
  });

  // ---------------------------------------------------------------- reports + admin

  const report = (token: string, body: Record<string, unknown>) => request(app).post(`/api/file/${token}/report`).send(body);
  const admin = (method: 'get' | 'post', url: string, key: string | null = ADMIN_TOKEN) => {
    const req = request(app)[method](`/api/admin${url}`);
    return key === null ? req : req.set('Authorization', `Bearer ${key}`);
  };

  it('a report is stored and shows up for the admin with the file names, reason and cleaned details', async () => {
    const token = await uploadToken({}, THREE_FILES);
    const res = await report(token, { reason: 'malware', details: '  looks   like\r\na phishing kit  ' });
    assert.equal(res.status, 201);
    assert.deepEqual(res.body.data, { token, reported: true });
    await report(token, { reason: 'other' });

    const list = await admin('get', '/reports');
    assert.equal(list.status, 200);
    assert.equal(list.body.data.shares.length, 1);
    const shared = list.body.data.shares[0];
    assert.equal(shared.token, token);
    assert.equal(shared.status, 'active');
    assert.deepEqual(shared.files.map((f: { name: string }) => f.name), ['notes.txt', 'pixel.png', 'data.csv']);
    assert.deepEqual(shared.reports.map((r: { reason: string }) => r.reason).sort(), ['malware', 'other']);
    const malware = shared.reports.find((r: { reason: string }) => r.reason === 'malware');
    assert.equal(malware.details, 'looks like\na phishing kit');
    assert.equal(shared.reports.find((r: { reason: string }) => r.reason === 'other').details, null);
  });

  it('reports are validated: known reason, details up to 500 characters, live links only', async () => {
    const token = await uploadToken();
    assert.equal((await report(token, { reason: 'spam' })).status, 400);
    assert.equal((await report(token, {})).status, 400);
    assert.equal((await report(token, { reason: 'other', details: 42 })).status, 400);
    assert.equal((await report(token, { reason: 'other', details: 'x'.repeat(501) })).status, 400);
    assert.equal((await report(token, { reason: 'other', details: 'x'.repeat(500) })).status, 201);
    assert.equal((await report('0'.repeat(20), { reason: 'other' })).status, 404);
    assert.equal((await report('not-a-token', { reason: 'other' })).status, 400);

    const gone = await uploadToken({ expiresInHours: '1' });
    await prisma.share.update({ where: { token: gone }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const late = await report(gone, { reason: 'other' });
    assert.equal(late.status, 410);
    assert.equal(late.body.error.code, 'EXPIRED');
  });

  it('admin endpoints need the admin key', async () => {
    const missing = await admin('get', '/reports', null);
    assert.equal(missing.status, 401);
    assert.equal(missing.body.error.code, 'UNAUTHORIZED');
    assert.equal((await admin('get', '/reports', 'wrong-key')).status, 401);
    assert.equal((await admin('post', `/shares/${'0'.repeat(20)}/remove`, `${ADMIN_TOKEN}x`)).status, 401);
    assert.equal((await admin('get', '/reports')).status, 200);
  });

  it('removing a link deletes its files, resolves its reports and answers 410 REMOVED everywhere', async () => {
    const token = await uploadToken({ maxDownloads: '3' }, THREE_FILES);
    const files = await shareFiles(token);
    await report(token, { reason: 'illegal' });

    const res = await admin('post', `/shares/${token}/remove`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.removed, true);
    assert.equal(res.body.data.resolvedReports, 1);

    for (const f of files) assert.equal(await blobExists(f.storagePath), false);
    for (const r of [await info(token), await download(token), await downloadOne(token, files[0].id)]) {
      assert.equal(r.status, 410);
      assert.equal(r.body.error.code, 'REMOVED');
    }
    assert.equal((await report(token, { reason: 'other' })).status, 410);
    const status = await request(app).post('/api/status').send({ tokens: [token] });
    assert.equal(status.body.data.shares[0].status, 'removed');
    assert.deepEqual((await admin('get', '/reports')).body.data.shares, []);
    const stored = await prisma.report.findFirst({ where: { share: { token } } });
    assert.equal(stored?.resolution, 'removed');
    assert.ok(stored?.resolvedAt);

    await runCleanup();
    assert.equal((await info(token)).body.error.code, 'REMOVED');
  });

  it('an admin can remove any link by its token, even without reports; unknown tokens are 404', async () => {
    const token = await uploadToken();
    const res = await admin('post', `/shares/${token}/remove`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.resolvedReports, 0);
    assert.equal((await info(token)).body.error.code, 'REMOVED');
    assert.equal((await admin('post', `/shares/${'0'.repeat(20)}/remove`)).status, 404);
    assert.equal((await admin('post', `/shares/${'0'.repeat(20)}/dismiss`)).status, 404);
  });

  it('dismissing reports keeps the link working and clears it from the admin list', async () => {
    const token = await uploadToken();
    await report(token, { reason: 'copyright' });
    await report(token, { reason: 'copyright' });
    const res = await admin('post', `/shares/${token}/dismiss`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.resolvedReports, 2);
    assert.equal((await info(token)).status, 200);
    assert.deepEqual((await admin('get', '/reports')).body.data.shares, []);

    await report(token, { reason: 'privacy' });
    const again = (await admin('get', '/reports')).body.data.shares;
    assert.equal(again.length, 1);
    assert.deepEqual(again[0].reports.map((r: { reason: string }) => r.reason), ['privacy']);
  });

  it('the admin list never shows the names of an encrypted link', async () => {
    const token = (await upload({ encrypted: 'true', encryptedManifest: 'M'.repeat(64) }, [
      { name: 'a.txt', content: Buffer.concat([Buffer.alloc(28, 1), Buffer.from('x')]) },
    ])).body.data.token;
    await report(token, { reason: 'malware' });
    const [shared] = (await admin('get', '/reports')).body.data.shares;
    assert.equal(shared.encrypted, true);
    assert.equal(shared.fileCount, 1);
    assert.deepEqual(shared.files, []);
  });

  it('a removed link is purged but its reports stay as a record until the retention time is over', async () => {
    const token = await uploadToken();
    await report(token, { reason: 'illegal', details: 'stolen photos' });
    const open = await uploadToken();
    await report(open, { reason: 'other' });
    await admin('post', `/shares/${token}/remove`);
    await prisma.share.update({ where: { token }, data: { deletedAt: new Date(Date.now() - 48 * 3_600_000) } });

    await runCleanup();
    assert.equal(await prisma.share.findUnique({ where: { token } }), null);
    const [kept] = await prisma.report.findMany({ where: { shareToken: token } });
    assert.equal(kept.shareId, null);
    assert.equal(kept.reason, 'illegal');
    assert.equal(kept.details, 'stolen photos');
    assert.equal(kept.resolution, 'removed');

    await prisma.report.updateMany({ data: { createdAt: new Date(Date.now() - 89 * 86_400_000) } });
    await runCleanup();
    assert.equal(await prisma.report.count(), 2);

    await prisma.report.updateMany({ data: { createdAt: new Date(Date.now() - 91 * 86_400_000) } });
    await runCleanup();
    assert.deepEqual((await prisma.report.findMany()).map((r) => r.shareToken), [open]);
  });

  it('removing a link nobody reported leaves one record, also when removed twice', async () => {
    const token = await uploadToken();
    await admin('post', `/shares/${token}/remove`);
    await admin('post', `/shares/${token}/remove`);
    const records = await prisma.report.findMany({ where: { shareToken: token } });
    assert.deepEqual(records.map((r) => [r.reason, r.resolution]), [['admin', 'removed']]);
    assert.deepEqual((await admin('get', '/reports')).body.data.shares, []);
  });

  // ---------------------------------------------------------------- link previews

  it('HEAD requests describe the download without using it up', async () => {
    const one = await uploadToken({ burnAfterReading: 'true' });
    const head = await request(app).head(`/api/file/${one}/download`);
    assert.equal(head.status, 200);
    assert.equal(head.headers['content-length'], String(TEXT.length));
    assert.match(head.headers['content-disposition'], /hello\.txt/);

    const many = await uploadToken({ maxDownloads: '1' }, THREE_FILES);
    const [file] = await shareFiles(many);
    const zip = await request(app).head(`/api/file/${many}/download`);
    assert.equal(zip.status, 200);
    assert.equal(zip.headers['content-type'], 'application/zip');
    assert.equal((await request(app).head(`/api/file/${many}/files/${file.id}/download`)).status, 200);

    const locked = await uploadToken({ password: 'secret123' });
    assert.equal((await request(app).head(`/api/file/${locked}/download`)).status, 401);

    for (const f of [...(await shareFiles(one)), ...(await shareFiles(many))]) assert.equal(f.downloadCount, 0);
    assert.equal((await download(one)).text, TEXT);
  });

  it('chat apps fetching a link preview cannot use up a download; browsers still can', async () => {
    const token = await uploadToken({ burnAfterReading: 'true' });
    const [file] = await shareFiles(token);
    const bots = [
      'WhatsApp/2.23.20.0 A',
      'facebookexternalhit/1.1 Facebot Twitterbot/1.0',
      'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
      'TelegramBot (like TwitterBot)',
      'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
    ];
    for (const bot of bots) {
      for (const url of [`/api/file/${token}/download`, `/api/file/${token}/files/${file.id}/download`]) {
        const res = await request(app).get(url).set('User-Agent', bot);
        assert.equal(res.status, 403, bot);
      }
    }
    assert.equal((await info(token)).body.data.status, 'active');
    const phone = 'Mozilla/5.0 (Linux; Android 14; CUBOT X70) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
    const res = await download(token).set('User-Agent', phone);
    assert.equal(res.status, 200);
    assert.equal(res.text, TEXT);
  });

  it('an open report stays on the admin list after its link was purged, and can still be closed', async () => {
    const token = await uploadToken();
    await report(token, { reason: 'malware', details: 'fake invoice' });
    await prisma.share.update({ where: { token }, data: { isDeleted: true, deletedAt: new Date(Date.now() - 48 * 3_600_000) } });
    await runCleanup();
    assert.equal(await prisma.share.findUnique({ where: { token } }), null);

    const [gone] = (await admin('get', '/reports')).body.data.shares;
    assert.equal(gone.token, token);
    assert.equal(gone.status, 'missing');
    assert.deepEqual(gone.files, []);
    assert.equal(gone.reports[0].details, 'fake invoice');

    const res = await admin('post', `/shares/${token}/dismiss`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.resolvedReports, 1);
    assert.deepEqual((await admin('get', '/reports')).body.data.shares, []);
    assert.equal((await prisma.report.findFirst({ where: { shareToken: token } }))?.resolution, 'dismissed');
  });

  it('several takedowns of one link at the same moment leave exactly one record', async () => {
    const token = await uploadToken();
    const results = await Promise.all(Array.from({ length: 5 }, () => admin('post', `/shares/${token}/remove`)));
    assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200, 200]);
    assert.equal(await prisma.report.count({ where: { shareToken: token } }), 1);
  });

  it('a takedown that cannot delete a file says so, stays on the admin list and can be repeated', async () => {
    const token = await uploadToken({}, THREE_FILES);
    await report(token, { reason: 'illegal' });
    const [stuck, ...others] = await shareFiles(token);
    const blob = path.join(TEST_STORAGE, stuck.storagePath);
    fs.rmSync(blob);
    fs.mkdirSync(blob);

    const first = await admin('post', `/shares/${token}/remove`);
    assert.equal(first.status, 200);
    assert.equal(first.body.data.failedFiles, 1);
    assert.equal(first.body.data.resolvedReports, 0);
    for (const f of others) assert.equal(await blobExists(f.storagePath), false);
    assert.equal((await download(token)).body.error.code, 'REMOVED');
    const [listed] = (await admin('get', '/reports')).body.data.shares;
    assert.equal(listed.status, 'removed');

    fs.rmdirSync(blob);
    const second = await admin('post', `/shares/${token}/remove`);
    assert.equal(second.body.data.failedFiles, 0);
    assert.equal(second.body.data.resolvedReports, 1);
    assert.deepEqual((await admin('get', '/reports')).body.data.shares, []);
    const records = await prisma.report.findMany({ where: { shareToken: token } });
    assert.deepEqual(records.map((r) => [r.reason, r.resolution]), [['illegal', 'removed']]);
  });

  it('password guessing from many addresses of one IPv6 network shares one limit', async () => {
    const token = await uploadToken({ password: 'secret123' });
    const guess = (ip: string, password = 'wrong-guess') => unlock(token, password).set('X-Forwarded-For', ip);
    for (let i = 1; i <= 10; i++) assert.equal((await guess(`2001:db8:1:2:${i}::${i}`)).status, 401);
    assert.equal((await guess('2001:db8:1:ff::99', 'secret123')).status, 429);
    assert.equal((await guess('2001:db8:1:100::1', 'secret123')).status, 200);

    for (let i = 0; i < 10; i++) assert.equal((await guess('::ffff:203.0.113.7')).status, 401);
    assert.equal((await guess('203.0.113.7')).status, 429);
    assert.equal((await guess('203.0.113.8', 'secret123')).status, 200);
  });

  it('after a failed takedown the reports cannot be dismissed; the cleanup job finishes it and records "removed"', async () => {
    const token = await uploadToken();
    await report(token, { reason: 'malware' });
    const [stuck] = await shareFiles(token);
    const blob = path.join(TEST_STORAGE, stuck.storagePath);
    fs.rmSync(blob);
    fs.mkdirSync(blob);
    assert.equal((await admin('post', `/shares/${token}/remove`)).body.data.failedFiles, 1);

    const dismissed = await admin('post', `/shares/${token}/dismiss`);
    assert.equal(dismissed.status, 410);
    assert.equal(dismissed.body.error.code, 'REMOVED');

    await prisma.share.update({ where: { token }, data: { deletedAt: new Date(Date.now() - 48 * 3_600_000) } });
    await prisma.report.updateMany({ data: { createdAt: new Date(Date.now() - 91 * 86_400_000) } });
    await runCleanup();
    assert.equal((await admin('get', '/reports')).body.data.shares.length, 1);

    await prisma.report.updateMany({ data: { createdAt: new Date() } });
    fs.rmdirSync(blob);
    await runCleanup();
    assert.equal(await prisma.share.findUnique({ where: { token } }), null);
    assert.deepEqual((await admin('get', '/reports')).body.data.shares, []);
    const records = await prisma.report.findMany({ where: { shareToken: token } });
    assert.deepEqual(records.map((r) => [r.reason, r.resolution]), [['malware', 'removed']]);
  });
});
