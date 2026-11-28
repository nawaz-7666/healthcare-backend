import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { CredentialsService } from './credentials.service.js';
import { JwtAuth } from './jwt-auth.provider.js';
import { LoginAttemptsService } from './login-attempts.service.js';
import { PasswordChangeGuard } from './password-change.guard.js';

@Module({
  imports: [UsersModule],
  controllers: [AuthController],
  providers: [CredentialsService, JwtAuth, LoginAttemptsService, { provide: APP_GUARD, useClass: PasswordChangeGuard }],
})
export class AuthModule {}
