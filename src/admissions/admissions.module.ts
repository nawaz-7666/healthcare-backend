import { Module } from '@nestjs/common';
import { AdmissionPolicy } from './admission.policy.js';
import { AdmissionsController } from './admissions.controller.js';
import { AdmissionsService } from './admissions.service.js';
import { RoomsController } from './rooms.controller.js';

@Module({
  controllers: [AdmissionsController, RoomsController],
  providers: [AdmissionsService, AdmissionPolicy],
  exports: [AdmissionsService],
})
export class AdmissionsModule {}
