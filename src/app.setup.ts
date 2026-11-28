import { StandardSchemaValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { requestContextMiddleware } from './common/request-context.js';
import { env } from './config/env.js';

/** HTTP-level setup shared by main.ts and the e2e tests, so tests run the same security settings. */
export function configureApp(app: NestExpressApplication) {
  app.set('trust proxy', 1); // behind Render's proxy: req.ip is the real client IP
  app.use(helmet());
  app.use(requestContextMiddleware);
  // API responses carry patient data: never let browsers or proxies keep a copy.
  app.use((_req: unknown, res: { setHeader(name: string, value: string): void }, next: () => void) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });
  app.enableCors({ origin: env.CORS_ORIGINS });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  return app;
}
