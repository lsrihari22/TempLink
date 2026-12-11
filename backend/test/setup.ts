// Import this first in every test file: pins config before ../src/env.ts is evaluated.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const TEST_STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'templink-test-'));
process.env.STORAGE_LOCAL_DIR = TEST_STORAGE;
process.env.DOWNLOAD_SIGNING_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.MAX_DOWNLOADS_CAP = '10';
process.env.MAX_EXPIRY_HOURS = '168';
process.env.PASSWORD_MIN_LENGTH = '6';
// Rate limits: generous for API/upload/download so tests don't trip them; unlock stays at the
// real default (10) because the integration tests check that password guessing is limited.
process.env.RATE_LIMIT_API = '10000';
process.env.RATE_LIMIT_UPLOAD = '10000';
process.env.RATE_LIMIT_DOWNLOAD = '10000';
process.env.RATE_LIMIT_UNLOCK = '10';
process.env.CLEANUP_ENABLED = 'false';
process.env.DB_LOG_QUERIES = 'false';
// Multi-file limits: 10 files, but only 1 MB in total, so the combined-size rule is easy to test.
process.env.MAX_FILES = '10';
process.env.MAX_TOTAL_SIZE_MB = '1';
// Server-wide storage cap: 2 MB, so "the server is full" is easy to test.
process.env.MAX_STORAGE_MB = '2';
