import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { initMonitoring } from './common/monitoring.js';
import { env } from './config/env.js';

initMonitoring();

const app = await NestFactory.create<NestExpressApplication>(AppModule, {
  logger: new ConsoleLogger({
    json: env.NODE_ENV === 'production',
    redact: ['password', 'passwordHash', 'authorization', 'accessToken'],
  }),
});

configureApp(app);
app.enableShutdownHooks();

await app.listen(env.PORT, '0.0.0.0');
