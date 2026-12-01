// Runs once before all e2e tests: bring the test database schema up to date.
import { execSync } from 'node:child_process'
import { BACKEND_DIR, TEST_DATABASE_URL } from './env.js'

export default function globalSetup() {
  execSync('npx prisma migrate deploy', {
    cwd: BACKEND_DIR,
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'pipe',
  })
}
