import { Body, Controller, Get, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { CurrentUser, PasswordHasher, Public, TokenService } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { Throttle } from '@nestjs/throttler';
import { AuditService } from '../audit/audit.service.js';
import { StaffUsersService } from '../users/staff-users.service.js';
import type { AuthUser } from './auth-user.js';
import { changePasswordSchema, loginSchema, type ChangePasswordInput, type LoginInput } from './auth.schemas.js';
import { CredentialsService } from './credentials.service.js';
import { LoginAttemptsService } from './login-attempts.service.js';
import { AllowWithPendingPasswordChange } from './password-change.guard.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly tokens: TokenService,
    private readonly users: StaffUsersService,
    private readonly passwordHasher: PasswordHasher,
    private readonly audit: AuditService,
    private readonly attempts: LoginAttemptsService,
  ) {}

  /** A token stamped with the user's current session version (`sv`). */
  private async issueFor(userId: string, sessionVersion: number) {
    const issued = await this.tokens.issue(userId, { method: 'password', claims: { sv: sessionVersion } });
    return { accessToken: issued.accessToken, expiresIn: issued.expiresIn };
  }

  /** Staff sign-in. Limited to 5 attempts per minute per IP. */
  @Public()
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async login(@Body({ schema: loginSchema }) body: LoginInput) {
    this.attempts.assertNotLocked(body.email);
    const user = await this.credentials.verify(body.email, body.password);
    if (!user) {
      const locked = this.attempts.recordFailure(body.email);
      await this.audit.record({ action: 'LOGIN_FAILED', entityType: 'Auth', userId: null, metadata: { email: body.email, ...(locked && { accountLocked: true }) } });
      throw new UnauthorizedException('Invalid email or password');
    }
    this.attempts.clear(body.email);

    const token = await this.issueFor(user.id, await this.users.sessionVersion(user.id));
    await this.users.recordLogin(user.id);
    await this.audit.record({ action: 'LOGIN', entityType: 'Auth', userId: user.id });
    return { ...token, user };
  }

  /** The signed-in staff member. */
  @Get('me')
  @Can.Anyone()
  @AllowWithPendingPasswordChange()
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  /**
   * Change your own password (also clears a pending "must change password").
   * Every other session is signed out; this device gets a fresh token.
   */
  @Post('change-password')
  @HttpCode(200)
  @Can.Anyone()
  @AllowWithPendingPasswordChange()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async changePassword(@CurrentUser() user: AuthUser, @Body({ schema: changePasswordSchema }) body: ChangePasswordInput) {
    const verified = await this.credentials.verify(user.email, body.currentPassword);
    if (!verified) throw new UnauthorizedException('Your current password is incorrect');
    const version = await this.users.setPassword(user.id, await this.passwordHasher.hash(body.newPassword), { mustChange: false });
    await this.audit.record({ action: 'UPDATE', entityType: 'User', entityId: user.id, metadata: { change: 'own-password' } });
    return this.issueFor(user.id, version);
  }

  /** Sign out on every device, e.g. after a lost phone or a shared computer. */
  @Post('sign-out-everywhere')
  @HttpCode(204)
  @Can.Anyone()
  @AllowWithPendingPasswordChange()
  async signOutEverywhere(@CurrentUser() user: AuthUser) {
    await this.users.signOutEverywhere(user.id);
    await this.audit.record({ action: 'UPDATE', entityType: 'User', entityId: user.id, metadata: { change: 'sign-out-everywhere' } });
  }
}
