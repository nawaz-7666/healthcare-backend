import { Body, Controller, Get, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { CurrentUser, PasswordHasher, Public, TokenService } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { Throttle } from '@nestjs/throttler';
import { AuditService } from '../audit/audit.service.js';
import { StaffUsersService } from '../users/staff-users.service.js';
import type { AuthUser } from './auth-user.js';
import { changePasswordSchema, loginSchema, type ChangePasswordInput, type LoginInput } from './auth.schemas.js';
import { CredentialsService } from './credentials.service.js';
import { AllowWithPendingPasswordChange } from './password-change.guard.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly tokens: TokenService,
    private readonly users: StaffUsersService,
    private readonly passwordHasher: PasswordHasher,
    private readonly audit: AuditService,
  ) {}

  /** Staff sign-in. Limited to 5 attempts per minute per IP. */
  @Public()
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async login(@Body({ schema: loginSchema }) body: LoginInput) {
    const user = await this.credentials.verify(body.email, body.password);
    if (!user) {
      await this.audit.record({ action: 'LOGIN_FAILED', entityType: 'Auth', userId: null, metadata: { email: body.email } });
      throw new UnauthorizedException('Invalid email or password');
    }

    const issued = await this.tokens.issue(user.id, { method: 'password' });
    await this.users.recordLogin(user.id);
    await this.audit.record({ action: 'LOGIN', entityType: 'Auth', userId: user.id });
    return { accessToken: issued.accessToken, expiresIn: issued.expiresIn, user };
  }

  /** The signed-in staff member. */
  @Get('me')
  @Can.Anyone()
  @AllowWithPendingPasswordChange()
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  /** Change your own password (also clears a pending "must change password"). */
  @Post('change-password')
  @HttpCode(204)
  @Can.Anyone()
  @AllowWithPendingPasswordChange()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async changePassword(@CurrentUser() user: AuthUser, @Body({ schema: changePasswordSchema }) body: ChangePasswordInput) {
    const verified = await this.credentials.verify(user.email, body.currentPassword);
    if (!verified) throw new UnauthorizedException('Your current password is incorrect');
    await this.users.setPassword(user.id, await this.passwordHasher.hash(body.newPassword), { mustChange: false });
    await this.audit.record({ action: 'UPDATE', entityType: 'User', entityId: user.id, metadata: { change: 'own-password' } });
  }
}
