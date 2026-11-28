import { Module } from '@nestjs/common';
import { DoctorPolicy } from './doctor.policy.js';
import { DoctorsController } from './doctors.controller.js';
import { DoctorsService } from './doctors.service.js';
import { SlotsService } from './slots.service.js';

@Module({
  controllers: [DoctorsController],
  providers: [DoctorsService, SlotsService, DoctorPolicy],
  exports: [DoctorsService, SlotsService],
})
export class DoctorsModule {}
