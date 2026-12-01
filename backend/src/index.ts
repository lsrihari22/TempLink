import { env } from './env.js';
import app from './app.js';
import { prisma } from './database/client.js';
import { startCleanup, stopCleanup } from './jobs/cleanup.js';

const server = app.listen(env.PORT, () => {
  console.log(`TempLink API listening on port ${env.PORT} (${env.NODE_ENV})`);
});

// Keep connections alive but avoid hanging forever (slightly below common LB idle timeouts).
server.keepAliveTimeout = 75_000;
server.headersTimeout = 76_000; // must be greater than keepAliveTimeout

if (env.CLEANUP_ENABLED) startCleanup();

let isShuttingDown = false;

async function gracefulShutdown(signal: string, exitCode = 0) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n${signal} received. Starting graceful shutdown...`);

  const forceTimer = setTimeout(() => {
    console.error('Forced shutdown after timeout.');
    process.exit(1);
  }, 30_000);

  app.locals.isDraining = true;
  try {
    await stopCleanup();
  } catch {
    /* ignore */
  }

  server.close(async (err?: Error) => {
    if (err) console.error('Error closing HTTP server:', err);
    try {
      await prisma.$disconnect();
    } catch (e) {
      console.error('Error disconnecting Prisma:', e);
    }
    clearTimeout(forceTimer);
    console.log('Shutdown complete.');
    process.exit(err ? 1 : exitCode);
  });
}

process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
  void gracefulShutdown('uncaughtException', 1);
});
// A stray rejected promise should be visible but must not take the whole service down.
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});
