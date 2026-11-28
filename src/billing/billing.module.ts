import { Module } from '@nestjs/common';
import { BillingController } from './billing.controller.js';
import { BillingPolicy } from './billing.policy.js';
import { BillingService } from './billing.service.js';
import { ReportsService } from './reports.service.js';

@Module({
  controllers: [BillingController],
  providers: [BillingService, ReportsService, BillingPolicy],
  exports: [BillingService, ReportsService],
})
export class BillingModule {}
