import type { ThrottlerStorage } from '@nestjs/throttler';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { FallbackThrottlerStorage } from './throttle-storage';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('counts here while Redis is away, and asks it again only after five seconds', async () => {
  const redis = vi.fn<ThrottlerStorage['increment']>().mockRejectedValue(new Error('timed out'));
  const storage = new FallbackThrottlerStorage({ increment: redis });
  const hits = async () => (await storage.increment('a visitor', 60_000, 10, 0, 'auth')).totalHits;

  expect([await hits(), await hits(), await hits()]).toEqual([1, 2, 3]);
  expect(redis).toHaveBeenCalledTimes(1);

  const back = { totalHits: 40, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 };
  redis.mockResolvedValue(back);
  vi.advanceTimersByTime(5_000);
  expect([await hits(), await hits()]).toEqual([40, 40]);
  expect(redis).toHaveBeenCalledTimes(3);
});
