import { Module } from '@nestjs/common';
import { AppointmentsModule } from '../appointments/appointments.module.js';
import { DoctorsModule } from '../doctors/doctors.module.js';
import { PublicController } from './public.controller.js';

@Module({
  imports: [DoctorsModule, AppointmentsModule],
  controllers: [PublicController],
})
export class PublicModule {}
