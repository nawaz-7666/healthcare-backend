import { Module } from '@nestjs/common';
import { PatientPolicy } from './patient.policy.js';
import { PatientsController } from './patients.controller.js';
import { PatientsService } from './patients.service.js';

@Module({
  controllers: [PatientsController],
  providers: [PatientsService, PatientPolicy],
  exports: [PatientsService],
})
export class PatientsModule {}
