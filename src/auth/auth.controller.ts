import { Body, Controller, Get, HttpCode, Post, Req, UnauthorizedException } from '@nestjs/common';
import { CurrentUser, Public, TokenService } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service.js';
import { StaffUsersService } from '../users/staff-users.service.js';
import type { AuthUser } from './auth-user.js';
import { loginSchema, type LoginInput } from './auth.schemas.js';
import { CredentialsService } from './credentials.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly tokens: TokenService,
    private readonly users: StaffUsersService,
    private readonly audit: AuditService,
  ) {}

  /** Staff sign-in. Limited to 5 attempts per minute per IP. */
  @Public()
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async login(@Body({ schema: loginSchema }) body: LoginInput, @Req() req: Request) {
    const user = await this.credentials.verify(body.email, body.password);
    const client = { ipAddress: req.ip ?? null, userAgent: req.get('user-agent') ?? null };

    if (!user) {
      await this.audit.record({ action: 'LOGIN_FAILED', entityType: 'Auth', metadata: { email: body.email }, ...client });
      throw new UnauthorizedException('Invalid email or password');
    }

    const issued = await this.tokens.issue(user.id, { method: 'password' });
    await this.users.recordLogin(user.id);
    await this.audit.record({ action: 'LOGIN', entityType: 'Auth', userId: user.id, ...client });
    return { accessToken: issued.accessToken, expiresIn: issued.expiresIn, user };
  }

  /** The signed-in staff member. */
  @Get('me')
  @Can.Anyone()
  me(@CurrentUser() user: AuthUser) {
    return user;
  }
}
