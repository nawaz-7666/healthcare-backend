import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { idParamSchema } from '../users/users.schemas.js';
import { PatientPolicy } from './patient.policy.js';
import {
  createAllergySchema,
  createHistorySchema,
  createMedicationSchema,
  createPatientSchema,
  createVitalSchema,
  listPatientsQuerySchema,
  updateAllergySchema,
  updateHistorySchema,
  updateMedicationSchema,
  updatePatientSchema,
  type CreateAllergyInput,
  type CreateHistoryInput,
  type CreateMedicationInput,
  type CreatePatientInput,
  type CreateVitalInput,
  type ListPatientsQuery,
  type UpdateAllergyInput,
  type UpdateHistoryInput,
  type UpdateMedicationInput,
  type UpdatePatientInput,
} from './patients.schemas.js';
import { PatientsService } from './patients.service.js';

@Controller('patients')
export class PatientsController {
  constructor(private readonly patients: PatientsService) {}

  @Get()
  @Can(PatientPolicy, 'view')
  list(@Query({ schema: listPatientsQuerySchema }) query: ListPatientsQuery) {
    return this.patients.list(query);
  }

  @Post()
  @Can(PatientPolicy, 'register')
  create(@Body({ schema: createPatientSchema }) body: CreatePatientInput) {
    return this.patients.create(body);
  }

  @Get(':id')
  @Can(PatientPolicy, 'view')
  get(@Param('id', { schema: idParamSchema }) id: string) {
    return this.patients.get(id);
  }

  @Patch(':id')
  @Can(PatientPolicy, 'editDemographics')
  update(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: updatePatientSchema }) body: UpdatePatientInput) {
    return this.patients.update(id, body);
  }

  // ── Clinical records (doctors and nurses) ──

  @Post(':id/allergies')
  @Can(PatientPolicy, 'editClinical')
  addAllergy(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: createAllergySchema }) body: CreateAllergyInput) {
    return this.patients.addAllergy(id, body);
  }

  @Patch(':id/allergies/:itemId')
  @Can(PatientPolicy, 'editClinical')
  updateAllergy(
    @Param('id', { schema: idParamSchema }) id: string,
    @Param('itemId', { schema: idParamSchema }) itemId: string,
    @Body({ schema: updateAllergySchema }) body: UpdateAllergyInput,
  ) {
    return this.patients.updateAllergy(id, itemId, body);
  }

  @Post(':id/history')
  @Can(PatientPolicy, 'editClinical')
  addHistory(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: createHistorySchema }) body: CreateHistoryInput) {
    return this.patients.addHistory(id, body);
  }

  @Patch(':id/history/:itemId')
  @Can(PatientPolicy, 'editClinical')
  updateHistory(
    @Param('id', { schema: idParamSchema }) id: string,
    @Param('itemId', { schema: idParamSchema }) itemId: string,
    @Body({ schema: updateHistorySchema }) body: UpdateHistoryInput,
  ) {
    return this.patients.updateHistory(id, itemId, body);
  }

  @Post(':id/medications')
  @Can(PatientPolicy, 'editClinical')
  addMedication(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: createMedicationSchema }) body: CreateMedicationInput) {
    return this.patients.addMedication(id, body);
  }

  @Patch(':id/medications/:itemId')
  @Can(PatientPolicy, 'editClinical')
  updateMedication(
    @Param('id', { schema: idParamSchema }) id: string,
    @Param('itemId', { schema: idParamSchema }) itemId: string,
    @Body({ schema: updateMedicationSchema }) body: UpdateMedicationInput,
  ) {
    return this.patients.updateMedication(id, itemId, body);
  }

  @Post(':id/vitals')
  @Can(PatientPolicy, 'editClinical')
  addVital(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: createVitalSchema }) body: CreateVitalInput) {
    return this.patients.addVital(id, body);
  }
}
