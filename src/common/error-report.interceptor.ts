import { HttpException, Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { catchError, throwError } from 'rxjs';
import { Prisma } from '../generated/prisma/client.js';
import { reportError } from './monitoring.js';

/** Reports unexpected server errors (not 4xx, not known database conflicts) to error monitoring, then re-throws. */
@Injectable()
export class ErrorReportInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    return next.handle().pipe(
      catchError((error: unknown) => {
        const expected =
          (error instanceof HttpException && error.getStatus() < 500) ||
          (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2025', 'P2003'].includes(error.code));
        if (!expected && context.getType() === 'http') {
          const req = context.switchToHttp().getRequest<{ user?: { id?: string }; route?: { path?: string }; method?: string }>();
          // Route pattern (e.g. /api/patients/:id), never the real URL with ids or query values.
          reportError(error, { userId: req.user?.id, route: `${req.method} ${req.route?.path ?? 'unknown'}` });
        }
        return throwError(() => error);
      }),
    );
  }
}
