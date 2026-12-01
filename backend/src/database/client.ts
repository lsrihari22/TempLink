import '../env.js'; // make sure backend/.env is loaded before Prisma reads DATABASE_URL
import { PrismaClient } from '@prisma/client';
import { env } from '../env.js';

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: env.IS_PROD ? ['error', 'warn'] : ['query', 'error', 'warn'],
    errorFormat: env.IS_PROD ? 'minimal' : 'pretty',
  });

if (!env.IS_PROD) {
  globalForPrisma.prisma = prisma;
}
