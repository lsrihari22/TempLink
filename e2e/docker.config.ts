import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './docker',
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.DOCKER_SITE_URL ?? 'http://localhost:8080',
    channel: process.env.CI ? 'chrome' : undefined,
    trace: 'retain-on-failure',
    acceptDownloads: true,
  },
})
