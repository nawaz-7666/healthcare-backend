import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

export interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

/** Per-request details (client IP, browser) available anywhere the request is being handled, e.g. for audit logs. */
export const requestContext = new AsyncLocalStorage<RequestMeta>();

export function requestContextMiddleware(req: Request, _res: Response, next: NextFunction) {
  requestContext.run({ ipAddress: req.ip ?? null, userAgent: req.get('user-agent')?.slice(0, 500) ?? null }, next);
}
