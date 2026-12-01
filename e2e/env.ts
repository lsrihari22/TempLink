// Shared settings for the end-to-end run. Imported by playwright.config.ts and global-setup.ts.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
export const BACKEND_DIR = path.resolve(here, '../backend')
export const FRONTEND_DIR = path.resolve(here, '../frontend')
// Uploads made during the e2e run (git-ignored), separate from your real uploads/ folder.
export const STORAGE_DIR = path.join(here, '.storage')

// Own ports, so the e2e servers never collide with `pnpm dev` (3000 / 5173).
export const API_PORT = 3100
export const WEB_PORT = 5174
export const BASE_URL = `http://localhost:${WEB_PORT}`

try {
  process.loadEnvFile(path.join(BACKEND_DIR, '.env')) // shell variables (e.g. in CI) win
} catch {
  /* no backend/.env (CI) */
}

const url = process.env.TEST_DATABASE_URL?.trim()
if (!url) throw new Error('E2E tests need TEST_DATABASE_URL (in backend/.env or the shell)')
if (!/test/i.test(new URL(url).pathname)) {
  throw new Error('TEST_DATABASE_URL must point at a database whose name contains "test"')
}
export const TEST_DATABASE_URL = url
