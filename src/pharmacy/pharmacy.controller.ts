import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import type { z } from 'zod';
import { idParamSchema } from '../users/users.schemas.js';
import { PharmacyPolicy } from './pharmacy.policy.js';
import {
  adjustStockSchema,
  createMedicineSchema,
  createPrescriptionSchema,
  dispenseSchema,
  medicinesQuerySchema,
  prescriptionsQuerySchema,
  receiveStockSchema,
  updateMedicineSchema,
  type AdjustStockInput,
  type CreateMedicineInput,
  type CreatePrescriptionInput,
  type DispenseInput,
  type ReceiveStockInput,
  type UpdateMedicineInput,
} from './pharmacy.schemas.js';
import { PharmacyService } from './pharmacy.service.js';

@Controller()
export class PharmacyController {
  constructor(private readonly pharmacy: PharmacyService) {}

  @Get('medicines')
  @Can(PharmacyPolicy, 'viewStock')
  medicines(@Query({ schema: medicinesQuerySchema }) query: z.infer<typeof medicinesQuerySchema>) {
    return this.pharmacy.medicines(query.q, query.includeInactive);
  }

  @Post('medicines')
  @Can(PharmacyPolicy, 'manageStock')
  createMedicine(@Body({ schema: createMedicineSchema }) body: CreateMedicineInput) {
    return this.pharmacy.createMedicine(body);
  }

  @Patch('medicines/:id')
  @Can(PharmacyPolicy, 'manageStock')
  updateMedicine(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: updateMedicineSchema }) body: UpdateMedicineInput) {
    return this.pharmacy.updateMedicine(id, body);
  }

  @Post('medicines/:id/batches')
  @Can(PharmacyPolicy, 'manageStock')
  receive(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: receiveStockSchema }) body: ReceiveStockInput) {
    return this.pharmacy.receiveStock(id, body);
  }

  @Post('medicine-batches/:id/adjust')
  @Can(PharmacyPolicy, 'manageStock')
  adjust(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: adjustStockSchema }) body: AdjustStockInput) {
    return this.pharmacy.adjustStock(id, body);
  }

  @Get('pharmacy/alerts')
  @Can(PharmacyPolicy, 'viewStock')
  alerts() {
    return this.pharmacy.alerts();
  }

  @Post('pharmacy/dispense')
  @Can(PharmacyPolicy, 'dispense')
  dispense(@Body({ schema: dispenseSchema }) body: DispenseInput) {
    return this.pharmacy.dispense(body);
  }

  @Get('prescriptions')
  @Can(PharmacyPolicy, 'viewPrescriptions')
  prescriptions(@Query({ schema: prescriptionsQuerySchema }) query: z.infer<typeof prescriptionsQuerySchema>) {
    return this.pharmacy.prescriptions(query.patientId, query.pending);
  }

  @Get('prescriptions/:id')
  @Can(PharmacyPolicy, 'viewPrescriptions')
  prescription(@Param('id', { schema: idParamSchema }) id: string) {
    return this.pharmacy.prescription(id);
  }

  @Post('prescriptions')
  @Can(PharmacyPolicy, 'prescribe')
  prescribe(@Body({ schema: createPrescriptionSchema }) body: CreatePrescriptionInput) {
    return this.pharmacy.createPrescription(body);
  }
}
