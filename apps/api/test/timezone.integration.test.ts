import { afterAll, expect, it } from 'vitest';
import { PrismaClient, prismaOptions } from '@chat/db';

// A database server can run in any time zone. This role's sessions start in Santiago's.
const ROLE = 'timezone_probe';
const url = new URL(process.env.DATABASE_URL!);
const admin = new PrismaClient(prismaOptions());
url.username = ROLE;
url.password = ROLE;
const probe = new PrismaClient(prismaOptions(url.href));

afterAll(async () => {
  await probe.$disconnect();
  await admin.$executeRawUnsafe(`DROP ROLE IF EXISTS ${ROLE}`);
  await admin.$disconnect();
});

it('stores and reads the same instant whatever the time zone of the server', async () => {
  await admin.$executeRawUnsafe(`DROP ROLE IF EXISTS ${ROLE}`);
  await admin.$executeRawUnsafe(`CREATE ROLE ${ROLE} LOGIN PASSWORD '${ROLE}'`);
  await admin.$executeRawUnsafe(`ALTER ROLE ${ROLE} SET timezone = 'America/Santiago'`);

  const instant = new Date('2027-06-01T10:20:30.000Z');
  const epoch = instant.getTime() / 1000;
  const [row] = await probe.$queryRaw<{ stored: number; read: Date }[]>`
    SELECT extract(epoch FROM ${instant}::timestamptz)::float8 AS stored,
           to_timestamp(${epoch}::float8) AS read`;
  expect(row).toEqual({ stored: epoch, read: instant });
});
