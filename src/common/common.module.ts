import { Global, Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { ErrorReportInterceptor } from './error-report.interceptor.js';
import { PrismaExceptionFilter } from './prisma-exception.filter.js';
import { SequenceService } from './sequence.service.js';
import { SettingsController, SettingsPolicy } from './settings.controller.js';

@Global()
@Module({
  controllers: [SettingsController],
  providers: [
    SequenceService,
    SettingsPolicy,
    { provide: APP_FILTER, useClass: PrismaExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ErrorReportInterceptor },
  ],
  exports: [SequenceService],
})
export class CommonModule {}
