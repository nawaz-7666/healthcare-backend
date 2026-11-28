import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module.js';
import { PharmacyController } from './pharmacy.controller.js';
import { PharmacyPolicy } from './pharmacy.policy.js';
import { PharmacyService } from './pharmacy.service.js';

@Module({
  imports: [BillingModule],
  controllers: [PharmacyController],
  providers: [PharmacyService, PharmacyPolicy],
})
export class PharmacyModule {}
