import { Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { PrismaExceptionFilter } from './prisma-exception.filter.js';
import { SequenceService } from './sequence.service.js';

@Global()
@Module({
  providers: [SequenceService, { provide: APP_FILTER, useClass: PrismaExceptionFilter }],
  exports: [SequenceService],
})
export class CommonModule {}
