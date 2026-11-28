import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { env } from '../config/env.js';

// Imported AFTER AuthenticationModule: global guards run in module order, so request.user is set here.
@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: env.THROTTLE_LIMIT }],
      getTracker: (req) => (req.user ? `user:${req.user.id}` : `ip:${req.ip}`),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class RateLimitModule {}
