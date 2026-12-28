/**
 * The API's Redis connection, and the broadcast emitter built on it.
 *
 * **This process owns no Socket.io server.** It writes through
 * `services/messaging` like the gateway does, and then has to reach clients that
 * are connected to a gateway in a different process. `@socket.io/redis-emitter`
 * publishes onto the same channels `@socket.io/redis-adapter` subscribes to, so a
 * `channel.updated` emitted here arrives at every replica.
 *
 * That is also why the emitter is wrapped in `ChannelBroadcast` rather than used
 * directly: a REST rename and a socket send are two writes that must produce the
 * same event shape in the same room, and two hand-written mappings disagree
 * eventually. The failure is silent -- the write succeeds, the emit succeeds, and
 * the other person's client simply stops updating.
 *
 * One connection, not two. Unlike the gateway, this process never subscribes, so
 * it never puts a client into subscriber mode and never needs a second one.
 */
import { ChannelBroadcast } from '@chat/shared';
import { Emitter } from '@socket.io/redis-emitter';
import { Inject, Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { Redis } from 'ioredis';

import { API_CONFIG, type ApiConfig } from '../config/config';

@Injectable()
export class RedisService implements OnModuleInit, OnApplicationShutdown {
  readonly client: Redis;
  readonly broadcast: ChannelBroadcast;
  private down = false;

  constructor(@Inject(API_CONFIG) config: ApiConfig) {
    this.client = new Redis(config.redisUrl, {
      // Fail rather than queue. The default buffers commands issued before the
      // connection is up and replays them, which would let a health check pass
      // against a Redis that is not there.
      enableOfflineQueue: false,
      // A command cut off by a drop is retried once, not for ten seconds.
      maxRetriesPerRequest: 1,
      // Not sent again later either: by then the caller has been told that it failed.
      autoResendUnfulfilledCommands: false,
      lazyConnect: true,
      // A Redis that accepts commands and never answers must not hold a request open.
      commandTimeout: 2_000,
    });

    // Attached in the constructor, before anything can connect. ioredis emits
    // `error` on a blip, and an EventEmitter with no `error` listener throws,
    // which in Node is an uncaught exception that takes the whole API down
    // because Redis hiccuped for 200ms.
    //
    // Logged once per outage. ioredis reports every attempt to reconnect.
    this.client.on('error', (error) => {
      if (this.down) return;
      this.down = true;
      console.error(`[api] Redis is not answering: ${error.message}`);
    });
    this.client.on('ready', () => {
      if (this.down) console.warn('[api] Redis is back');
      this.down = false;
    });

    // The emitter drops the promise of every publish, and a rejection nobody handles
    // ends the process. A failed one must not fail a write that already committed
    // either: the row is in Postgres, and a client that missed it catches up.
    const publisher = {
      publish: (channel: string, message: string | Buffer): Promise<unknown> =>
        this.client.publish(channel, message).catch((error: unknown) => {
          if (!this.down)
            console.error('[api] broadcast failed', error instanceof Error ? error.message : error);
        }),
    };
    this.broadcast = new ChannelBroadcast(new Emitter(publisher), {
      onFailure: (event, error) => {
        console.error(`[api] broadcast failed for ${event}`, error);
      },
    });
  }

  async onModuleInit(): Promise<void> {
    await this.client.connect();
  }

  /** Not `onModuleDestroy`, which Nest runs while requests are still being answered. */
  async onApplicationShutdown(): Promise<void> {
    // `quit`, not `disconnect`: it waits for in-flight replies, so a broadcast
    // issued microseconds before shutdown still leaves the process. With Redis gone there
    // is nothing to wait for, and `disconnect` stops the attempts to reconnect.
    await this.client.quit().catch(() => {
      this.client.disconnect();
    });
  }
}
