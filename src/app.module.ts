import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { RateLimitModule } from './common/rate-limit.module.js';
import { env } from './config/env.js';
import { HealthModule } from './health/health.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [
    // Order matters: authentication guard → authorization guard → rate limiter.
    AuthenticationModule.forRoot({
      accessToken: { key: env.JWT_SECRET, ttl: env.JWT_TTL },
      // Bearer tokens only (frontend and API live on different domains). Staff sign in again after JWT_TTL.
      refreshToken: false,
    }),
    AuthorizationModule.forRoot(),
    RateLimitModule,
    PrismaModule,
    AuditModule,
    HealthModule,
    UsersModule,
    AuthModule,
  ],
})
export class AppModule {}
