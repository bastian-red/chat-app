/**
 * How long Redis is left alone after it fails. One that hangs costs a second each time it is
 * asked, and a request asks once per budget.
 */
const ASK_AGAIN_MS = 5_000;

/**
 * Rate-limit counters in Redis, and in this process while Redis is not answering.
 *
 * Failing closed would refuse every request, and the messages are in Postgres, so the app
 * can go on without Redis. Failing open would leave sign-in with no limit, and an outage
 * is a good moment to guess passwords. So each API process counts on its own until Redis
 * is back: with several replicas the budget is per replica, which is looser and still a
 * limit. Counters start from zero on each change of side.
 */
import { ThrottlerStorageService, type ThrottlerStorage } from '@nestjs/throttler';

export class FallbackThrottlerStorage implements ThrottlerStorage {
  private readonly local = new ThrottlerStorageService();
  private askAgainAt = 0;

  constructor(private readonly shared: ThrottlerStorage) {}

  async increment(
    ...call: Parameters<ThrottlerStorage['increment']>
  ): ReturnType<ThrottlerStorage['increment']> {
    if (Date.now() < this.askAgainAt) return this.local.increment(...call);
    try {
      return await this.shared.increment(...call);
    } catch {
      this.askAgainAt = Date.now() + ASK_AGAIN_MS;
      // Not logged here: the connection logs the outage, once.
      return this.local.increment(...call);
    }
  }

  /** The local counters hold timers. */
  onApplicationShutdown(): void {
    this.local.onApplicationShutdown();
  }
}
