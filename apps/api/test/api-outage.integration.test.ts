import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  person,
  prisma,
  proxyTo,
  redisProxy,
  scratchChannel,
  startApp,
  type AppProcess,
  type Person,
  type Proxy,
} from './harness';

/** The API while Redis or Postgres is away. Messages live in Postgres; Redis can be missed. */
describe('the API during an outage', () => {
  let ana: Person;
  let api: AppProcess;
  let redis: Proxy;
  let postgres: Proxy;
  let channelId: string;

  const call = async (
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; body: any }> => {
    const response = await fetch(`${api.url}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        authorization: `Bearer ${ana.token}`,
        'content-type': 'application/json',
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
    return { status: response.status, body: await response.json() };
  };

  const signIn = (address: string, password = 'wrong-password-123') =>
    call('/auth/sign-in', { email: ana.email, password }, { 'x-forwarded-for': address });

  const waitForHealth = (status: number) =>
    vi.waitFor(async () => expect((await call('/health')).status).toBe(status), {
      timeout: 20_000,
      interval: 200,
    });

  beforeAll(async () => {
    ana = await person('ana@chat.test');
    channelId = (await scratchChannel('api-outage', [ana.id])).id;
    redis = await redisProxy();
    postgres = await proxyTo(process.env.DATABASE_URL!);
    api = await startApp('api', 4996, { REDIS_URL: redis.url, DATABASE_URL: postgres.url });
  });

  afterAll(async () => {
    api.child.kill('SIGKILL');
    await Promise.all([redis.cut(), postgres.cut()]);
    await prisma.channel.deleteMany({ where: { id: channelId } });
  });

  it('answers without Redis, and still limits sign-in', async () => {
    await redis.cut();
    await waitForHealth(503);

    expect((await call('/channels')).status).toBe(200);
    expect((await call(`/channels/${channelId}`)).body.members).toMatchObject([
      { userId: ana.id, presence: 'offline' },
    ]);
    const sent = { channelId, clientMessageId: 'without-redis', body: 'without Redis' };
    expect((await call(`/channels/${channelId}/messages`, sent)).status).toBe(201);

    const address = '10.9.9.9';
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await signIn(address)).status);
    expect(statuses).toEqual([...Array<number>(10).fill(401), 429]);

    expect(api.output().match(/Redis is not answering/g)).toHaveLength(1);
    expect(api.output()).not.toMatch(/unhandled|broadcast failed/);
  });

  it('goes back to Redis by itself', async () => {
    await redis.restore();
    await waitForHealth(200);
    expect(api.output()).toContain('Redis is back');
  });

  it('answers 503 and a reason without Postgres, then recovers', async () => {
    await postgres.cut();

    for (const path of ['/channels', `/channels/${channelId}`]) {
      expect(await call(path)).toEqual({
        status: 503,
        body: {
          code: 'UNAVAILABLE',
          message: expect.stringContaining('cannot reach its database'),
        },
      });
    }
    expect((await signIn('10.9.9.8')).status).toBe(503);
    expect((await call('/health')).status).toBe(503);

    await postgres.restore();
    await waitForHealth(200);
    expect((await call('/channels')).status).toBe(200);
  });

  it('stops cleanly while both are away', async () => {
    await Promise.all([redis.cut(), postgres.cut()]);
    await waitForHealth(503);
    const started = Date.now();
    api.child.kill('SIGTERM');
    expect(await api.exited).toBe(0);
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});
