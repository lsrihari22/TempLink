// Manual one-off cleanup: `pnpm cleanup` (dev) or `node dist/jobs/runOnce.js` (prod).
import { prisma } from '../database/client.js';
import { runOnce } from './cleanup.js';

try {
  await runOnce();
} finally {
  await prisma.$disconnect();
}
