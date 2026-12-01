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
