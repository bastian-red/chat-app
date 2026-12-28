/**
 * The application graph.
 *
 * Two global bindings, both chosen so the unsafe direction is the one that needs
 * a decision:
 *
 * - **`SessionGuard` is global.** A route added next year is authenticated
 *   unless somebody writes `@Public()` on it. The opposite arrangement -- a guard
 *   applied per controller -- fails silently in the direction that matters,
 *   because a forgotten decorator is an open endpoint and nothing about the code
 *   looks wrong.
 * - **`ThrottlerGuard` is global.** The general budget applies everywhere; the
 *   auth budget applies only to routes marked `@Budget('auth')`
 *   (`common/throttle.ts` explains why that needs a `skipIf`). `/health` is the
 *   single `@SkipThrottle()`.
 *
 * Guard order is the registration order, and it is deliberate: `SessionGuard`
 * runs first, so the throttler can count a signed-in call against its user. Every
 * signed-in call arrives from the web server's one address, and counting those
 * by address made one busy conversation throttle everybody. The token check this
 * puts in front of the throttler is one HMAC.
 *
 * The throttler's storage is Redis rather than the default in-memory one, because
 * a limit that resets when a process restarts, and that counts separately on each
 * replica, is not a limit. `common/throttle-storage.ts` says what happens without Redis.
 */
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';

import { API_CONFIG, type ApiConfig } from './config/config';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { ChannelsController } from './channels/channels.controller';
import { ChannelsService } from './channels/channels.service';
import { DomainErrorFilter } from './common/domain-error.filter';
import { HealthController } from './health/health.controller';
import { InfraModule } from './infra/infra.module';
import { RedisService } from './infra/redis.service';
import { SessionGuard } from './common/session.guard';
import { throttlers } from './common/throttle';
import { FallbackThrottlerStorage } from './common/throttle-storage';
import { UploadsController } from './uploads/uploads.controller';
import { UploadsService } from './uploads/uploads.service';

@Module({
  imports: [
    InfraModule,
    ThrottlerModule.forRootAsync({
      inject: [API_CONFIG, RedisService],
      useFactory: (config: ApiConfig, redis: RedisService) => ({
        throttlers: throttlers(config),
        errorMessage: 'Too many requests. Wait a few minutes and try again.',
        // The same connection the broadcast emitter uses. A second one would be a
        // second thing to fail and a second error listener to forget.
        storage: new FallbackThrottlerStorage(new ThrottlerStorageRedisService(redis.client)),
      }),
    }),
  ],
  controllers: [AuthController, ChannelsController, UploadsController, HealthController],
  providers: [
    AuthService,
    ChannelsService,
    UploadsService,
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: DomainErrorFilter },
  ],
})
export class AppModule {}
