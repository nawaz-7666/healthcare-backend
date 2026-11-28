import { ForbiddenException, Injectable, SetMetadata, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser } from './auth-user.js';

const ALLOW_PENDING_PASSWORD = 'vithara:allowPendingPasswordChange';

/** Marks routes a user may call while they still have to replace a temporary password. */
export const AllowWithPendingPasswordChange = () => SetMetadata(ALLOW_PENDING_PASSWORD, true);

/** Blocks everything except sign-in, /auth/me and change-password until a temporary password is replaced. */
@Injectable()
export class PasswordChangeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext) {
    if (context.getType() !== 'http') return true;
    const user = context.switchToHttp().getRequest<{ user?: AuthUser | null }>().user;
    if (!user?.mustChangePassword) return true;
    const allowed = this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_PASSWORD, [context.getHandler(), context.getClass()]);
    if (allowed) return true;
    throw new ForbiddenException({
      statusCode: 403,
      message: 'Please change your temporary password before continuing.',
      errorCode: 'password_change_required',
    });
  }
}
