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
  app.enableCors({ origin: env.CORS_ORIGINS });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  return app;
}
