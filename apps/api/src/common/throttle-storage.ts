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

  constructor(private readonly shared: ThrottlerStorage) {}

  async increment(
    ...call: Parameters<ThrottlerStorage['increment']>
  ): ReturnType<ThrottlerStorage['increment']> {
    try {
      return await this.shared.increment(...call);
    } catch {
      // Not logged here: the connection logs the outage, once.
      return this.local.increment(...call);
    }
  }

  /** The local counters hold timers. */
  onApplicationShutdown(): void {
    this.local.onApplicationShutdown();
  }
}
