import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

// Prisma 7 reads the CLI connection (migrate, db pull, studio) from here instead of schema.prisma.
// Migrations always need a direct Postgres connection, even when the app itself uses the
// RDS Data API at runtime (see src/utils/prisma.ts).
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'ts-node prisma/seed.ts',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
});
