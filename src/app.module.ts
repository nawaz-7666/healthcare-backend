import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { AdmissionsModule } from './admissions/admissions.module.js';
import { AppointmentsModule } from './appointments/appointments.module.js';
import { BillingModule } from './billing/billing.module.js';
import { ExportsModule } from './exports/exports.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PharmacyModule } from './pharmacy/pharmacy.module.js';
import { LabModule } from './lab/lab.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { CommonModule } from './common/common.module.js';
import { RateLimitModule } from './common/rate-limit.module.js';
import { env } from './config/env.js';
import { DoctorsModule } from './doctors/doctors.module.js';
import { HealthModule } from './health/health.module.js';
import { PatientsModule } from './patients/patients.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { PublicModule } from './public/public.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [
    // Order matters: authentication guard → authorization guard → rate limiter → password-change guard (AuthModule).
    AuthenticationModule.forRoot({
      accessToken: { key: env.JWT_SECRET, ttl: env.JWT_TTL },
      // Bearer tokens only (frontend and API live on different domains). Staff sign in again after JWT_TTL.
      refreshToken: false,
    }),
    AuthorizationModule.forRoot(),
    RateLimitModule,
    PrismaModule,
    CommonModule,
    AuditModule,
    HealthModule,
    UsersModule,
    AuthModule,
    PatientsModule,
    DoctorsModule,
    AppointmentsModule,
    PublicModule,
    AdmissionsModule,
    LabModule,
    BillingModule,
    PharmacyModule,
    NotificationsModule,
    ExportsModule,
  ],
})
export class AppModule {}
