import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { idParamSchema } from '../users/users.schemas.js';
import { AdmissionPolicy } from './admission.policy.js';
import {
  admitSchema,
  bedStatusSchema,
  clinicalSchema,
  dischargeSchema,
  doctorVisitSchema,
  listAdmissionsQuerySchema,
  transferSchema,
  type AdmitInput,
  type BedStatusInput,
  type ClinicalInput,
  type DischargeInput,
  type DoctorVisitInput,
  type ListAdmissionsQuery,
  type TransferInput,
} from './admissions.schemas.js';
import { AdmissionsService } from './admissions.service.js';

@Controller()
export class AdmissionsController {
  constructor(private readonly admissions: AdmissionsService) {}

  @Get('beds/board')
  @Can(AdmissionPolicy, 'view')
  board() {
    return this.admissions.bedBoard();
  }

  @Patch('beds/:id/status')
  @Can(AdmissionPolicy, 'manage')
  setBedStatus(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: bedStatusSchema }) body: BedStatusInput) {
    return this.admissions.setBedStatus(id, body);
  }

  @Get('admissions')
  @Can(AdmissionPolicy, 'view')
  list(@Query({ schema: listAdmissionsQuerySchema }) query: ListAdmissionsQuery) {
    return this.admissions.list(query);
  }

  @Get('admissions/:id')
  @Can(AdmissionPolicy, 'view')
  get(@Param('id', { schema: idParamSchema }) id: string) {
    return this.admissions.get(id);
  }

  @Post('admissions')
  @Can(AdmissionPolicy, 'manage')
  admit(@Body({ schema: admitSchema }) body: AdmitInput) {
    return this.admissions.admit(body);
  }

  @Post('admissions/:id/transfer')
  @HttpCode(200)
  @Can(AdmissionPolicy, 'manage')
  transfer(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: transferSchema }) body: TransferInput) {
    return this.admissions.transfer(id, body);
  }

  @Post('admissions/:id/doctor-visits')
  @Can(AdmissionPolicy, 'recordVisit')
  recordVisit(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: doctorVisitSchema }) body: DoctorVisitInput) {
    return this.admissions.recordDoctorVisit(id, body);
  }

  @Patch('admissions/:id/clinical')
  @Can(AdmissionPolicy, 'editClinical')
  updateClinical(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: clinicalSchema }) body: ClinicalInput) {
    return this.admissions.updateClinical(id, body);
  }

  @Post('admissions/:id/discharge')
  @HttpCode(200)
  @Can(AdmissionPolicy, 'manage')
  discharge(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: dischargeSchema }) body: DischargeInput) {
    return this.admissions.discharge(id, body);
  }
}
