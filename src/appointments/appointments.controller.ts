import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { idParamSchema } from '../users/users.schemas.js';
import { AppointmentPolicy } from './appointment.policy.js';
import {
  cancelSchema,
  checkInSchema,
  completeSchema,
  createAppointmentSchema,
  listAppointmentsQuerySchema,
  rescheduleSchema,
  type CancelInput,
  type CheckInInput,
  type CompleteInput,
  type CreateAppointmentInput,
  type ListAppointmentsQuery,
  type RescheduleInput,
} from './appointments.schemas.js';
import { AppointmentsService } from './appointments.service.js';

@Controller('appointments')
export class AppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Get()
  @Can(AppointmentPolicy, 'view')
  list(@Query({ schema: listAppointmentsQuerySchema }) query: ListAppointmentsQuery) {
    return this.appointments.list(query);
  }

  @Get(':id')
  @Can(AppointmentPolicy, 'view')
  get(@Param('id', { schema: idParamSchema }) id: string) {
    return this.appointments.get(id);
  }

  @Post()
  @Can(AppointmentPolicy, 'manage')
  create(@Body({ schema: createAppointmentSchema }) body: CreateAppointmentInput) {
    return this.appointments.createByStaff(body);
  }

  @Post(':id/reschedule')
  @HttpCode(200)
  @Can(AppointmentPolicy, 'manage')
  reschedule(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: rescheduleSchema }) body: RescheduleInput) {
    return this.appointments.reschedule(id, body);
  }

  @Post(':id/check-in')
  @HttpCode(200)
  @Can(AppointmentPolicy, 'manage')
  checkIn(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: checkInSchema }) body: CheckInInput) {
    return this.appointments.checkIn(id, body);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @Can(AppointmentPolicy, 'complete')
  complete(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: completeSchema }) body: CompleteInput) {
    return this.appointments.complete(id, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Can(AppointmentPolicy, 'manage')
  cancel(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: cancelSchema }) body: CancelInput) {
    return this.appointments.cancel(id, body);
  }

  @Post(':id/no-show')
  @HttpCode(200)
  @Can(AppointmentPolicy, 'manage')
  noShow(@Param('id', { schema: idParamSchema }) id: string) {
    return this.appointments.markNoShow(id);
  }
}
