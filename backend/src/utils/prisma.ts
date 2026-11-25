// Load backend/.env before reading DATABASE_URL / DATA_API_* (this module is imported before index.ts calls dotenv).
import 'dotenv/config';
import { PrismaClient, Prisma } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createPrismaPgAdapter } from 'data-api-client/compat/prisma';

/**
 * Picks how Prisma reaches the database:
 *
 * 1. RDS Data API (HTTPS, no open connections). Used when both
 *    DATA_API_RESOURCE_ARN and DATA_API_SECRET_ARN are set. Aurora only.
 * 2. Otherwise, a normal Postgres connection to DATABASE_URL, which is how the app worked before.
 *
 * Optional:
 *   DATA_API_DATABASE  database name (defaults to the one in DATABASE_URL, then "postgres")
 *   DATA_API_SCHEMA    Postgres schema (defaults to ?schema= in DATABASE_URL, then "public")
 *   DATA_API_REGION    AWS region (defaults to the region in the cluster ARN)
 */

/** Reads database, schema and connection options from DATABASE_URL, if it is set. */
function parseDatabaseUrl() {
  const raw = process.env.DATABASE_URL;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return { url, database: decodeURIComponent(url.pathname.replace(/^\//, '')) || undefined, schema: url.searchParams.get('schema') || undefined };
  } catch {
    return null;
  }
}

function createDataApiAdapter(resourceArn: string, secretArn: string) {
  const fromUrl = parseDatabaseUrl();
  const schema = process.env.DATA_API_SCHEMA || fromUrl?.schema || 'public';
  const region = process.env.DATA_API_REGION || resourceArn.split(':')[3] || undefined;

  const factory = createPrismaPgAdapter({
    resourceArn,
    secretArn,
    database: process.env.DATA_API_DATABASE || fromUrl?.database || 'postgres',
    region,
  });

  // The Data API adapter does not report a schema, so Prisma would query "public".
  // Report the configured schema so tables like svr_internal."Project" are found.
  const connect = factory.connect.bind(factory);
  factory.connect = async () => {
    const adapter = await connect();
    const info = adapter.getConnectionInfo();
    adapter.getConnectionInfo = () => ({ ...info, schemaName: schema });
    return adapter;
  };
  return factory;
}

function createDirectAdapter() {
  const parsed = parseDatabaseUrl();
  if (!parsed) throw new Error('DATABASE_URL is not set (and the Data API is not configured).');
  const { url, schema } = parsed;
  const params = url.searchParams;

  // These query parameters are Prisma-specific; node-postgres gets them as pool options instead.
  const sslmode = params.get('sslmode');
  const connectionLimit = Number(params.get('connection_limit')) || undefined;
  const connectTimeout = Number(params.get('connect_timeout') || params.get('pool_timeout')) || undefined;
  for (const key of ['schema', 'sslmode', 'connection_limit', 'connect_timeout', 'pool_timeout']) params.delete(key);

  return new PrismaPg(
    {
      connectionString: url.toString(),
      // sslmode=require meant "encrypt, don't verify the certificate" under Prisma 6. node-postgres would
      // verify it (and reject the RDS certificate), so keep the old behavior explicitly.
      ssl: sslmode && sslmode !== 'disable' ? { rejectUnauthorized: sslmode === 'verify-full' || sslmode === 'verify-ca' } : undefined,
      max: connectionLimit,
      connectionTimeoutMillis: connectTimeout ? connectTimeout * 1000 : undefined,
    },
    { schema },
  );
}

/** Builds a PrismaClient using the Data API when configured, otherwise DATABASE_URL. */
export function createPrismaClient() {
  const resourceArn = process.env.DATA_API_RESOURCE_ARN;
  const secretArn = process.env.DATA_API_SECRET_ARN;
  if (resourceArn && secretArn) {
    console.log('Prisma: using the RDS Data API');
    return new PrismaClient({ adapter: createDataApiAdapter(resourceArn, secretArn) });
  }
  return new PrismaClient({ adapter: createDirectAdapter() });
}

/**
 * A freshly started server (e.g. a serverless cold start) can fail its very first
 * query while the connection is being opened. These errors happen before anything
 * is sent to the database, so retrying them is safe even for writes.
 */
const isConnectError = (e: unknown) =>
  e instanceof Prisma.PrismaClientInitializationError ||
  (e instanceof Prisma.PrismaClientKnownRequestError && ['P1001', 'P1002', 'P1017', 'P2024'].includes(e.code));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const base = createPrismaClient();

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
