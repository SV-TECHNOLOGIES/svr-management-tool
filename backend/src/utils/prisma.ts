import { PrismaClient, Prisma } from '@prisma/client';

/**
 * A freshly started server (e.g. a serverless cold start) can fail its very first
 * query while the connection is being opened. These errors happen before anything
 * is sent to the database, so retrying them is safe even for writes.
 */
const isConnectError = (e: unknown) =>
  e instanceof Prisma.PrismaClientInitializationError ||
  (e instanceof Prisma.PrismaClientKnownRequestError && ['P1001', 'P1002', 'P1017', 'P2024'].includes(e.code));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const base = new PrismaClient();

export const prisma = base.$extends({
  query: {
    async $allOperations({ args, query }) {
      for (let attempt = 1; ; attempt++) {
        try {
          return await query(args);
        } catch (e) {
          if (attempt >= 3 || !isConnectError(e)) throw e;
          console.warn(`Database connection failed (attempt ${attempt}), retrying…`);
          await sleep(300 * attempt);
        }
      }
    },
  },
});
