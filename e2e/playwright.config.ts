// End-to-end tests: a real Chromium browser drives the real frontend + backend + Postgres.
// Run with `pnpm e2e` (first time: `pnpm --filter e2e exec playwright install chromium`).
import { defineConfig, devices } from '@playwright/test'
import { API_PORT, BACKEND_DIR, BASE_URL, FRONTEND_DIR, STORAGE_DIR, TEST_DATABASE_URL, WEB_PORT } from './env.js'

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  workers: 1, // one browser at a time: simple and predictable against a shared test database
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure', // on failure, keeps a step-by-step recording (npx playwright show-trace)
    acceptDownloads: true,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],

  // Playwright starts both servers, waits until they answer, and stops them afterwards.
  webServer: [
    {
      command: 'npx tsx src/index.ts',
      cwd: BACKEND_DIR,
      url: `http://localhost:${API_PORT}/readyz`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        PORT: String(API_PORT),
        DATABASE_URL: TEST_DATABASE_URL,
        STORAGE_LOCAL_DIR: STORAGE_DIR,
        DOWNLOAD_SIGNING_SECRET: 'e2e-signing-secret-e2e-signing-secret-0001',
        CLEANUP_ENABLED: 'false',
        DB_LOG_QUERIES: 'false',
        RATE_LIMIT_API: '10000',
        RATE_LIMIT_UPLOAD: '10000',
        RATE_LIMIT_DOWNLOAD: '10000',
        // Fixed limits, so the tests don't depend on whatever is in your personal backend/.env.
        // (Default downloads = 2, deliberately different from the UI's built-in fallback of 1.)
        DEFAULT_MAX_DOWNLOADS: '2',
        MAX_DOWNLOADS_CAP: '10',
        DEFAULT_EXPIRY_HOURS: '24',
        MAX_EXPIRY_HOURS: '168',
        MAX_FILE_SIZE_MB: '50',
        MAX_FILES: '10',
        MAX_TOTAL_SIZE_MB: '100',
        PASSWORD_MIN_LENGTH: '6',
        ADMIN_TOKEN: 'e2e-admin-token-e2e-admin-token-e2e-0001',
      },
    },
    {
      command: `npx vite --port ${WEB_PORT} --strictPort`,
      cwd: FRONTEND_DIR,
      url: BASE_URL,
      reuseExistingServer: false,
      timeout: 60_000,
      // Fast live-status polling (normally 15 s) so the 'download alert' test doesn't wait long.
      env: { API_PROXY_TARGET: `http://localhost:${API_PORT}`, VITE_STATUS_POLL_MS: '1000' },
    },
  ],
})
