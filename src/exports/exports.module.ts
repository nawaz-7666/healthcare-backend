import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module.js';
import { ExportPolicy, ExportsController } from './exports.controller.js';

@Module({
  imports: [BillingModule],
  controllers: [ExportsController],
  providers: [ExportPolicy],
})
export class ExportsModule {}
