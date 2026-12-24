import './prisma/load-env';
import { defineConfig } from 'prisma/config';

/** Read by the Prisma CLI only. The apps connect through src/index.ts. */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'tsx prisma/seed.ts' },
  // The direct connection. Migrations cannot run through a transaction-mode pooler:
  // they need a session, and they issue statements a pooler will not carry.
  //
  // Not the `env()` helper: it throws when the name is unset, and `generate` runs
  // in image builds that have no database.
  datasource: { url: process.env.DIRECT_DATABASE_URL },
});
