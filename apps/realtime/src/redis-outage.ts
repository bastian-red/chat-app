/**
 * What the gateway does when Redis goes away under it: stay up, and say so once.
 *
 * Redis carries messages between gateways and holds who is online. Messages live in
 * Postgres, so sending, reading and catching up all work without it. ioredis
 * reconnects by itself; all that is needed is that no failed command ends the process.
 */
import type { Redis } from 'ioredis';

export class RedisOutage {
  private down = false;
  private onBack: () => void = () => undefined;

  constructor(private readonly clients: readonly Redis[]) {
    for (const client of clients) {
      client.on('error', this.failed);
      client.on('ready', this.answered);
    }
  }

  /** Logs the first failure of an outage. Every event fails after it, for one reason. */
  failed = (error: unknown): void => {
    if (this.down) return;
    this.down = true;
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`[realtime] Redis is not answering, other gateways hear nothing: ${reason}`);
  };

  answered = (): void => {
    if (!this.down || this.clients.some((client) => client.status !== 'ready')) return;
    this.down = false;
    console.warn('[realtime] Redis is back');
    this.onBack();
  };

  /** What to do once an outage is over. */
  whenBack(work: () => void): void {
    this.onBack = work;
  }

  /**
   * The client, with commands that report a failure instead of rejecting.
   *
   * For the Socket.io adapter, which drops the promise of every publish. A rejection
   * nobody handles ends the process, and every socket on it.
   */
  guard(client: Redis, commands: readonly (keyof Redis)[]): Redis {
    return new Proxy(client, {
      get: (target, key) => {
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== 'function') return value;
        if (!commands.includes(key as keyof Redis)) return value.bind(target) as unknown;
        return (...args: unknown[]) =>
          (value.apply(target, args) as Promise<unknown>).then(this.answered, this.failed);
      },
    });
  }
}
