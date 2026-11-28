import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import type { z } from 'zod';
import { idParamSchema } from '../users/users.schemas.js';
import { DoctorPolicy } from './doctor.policy.js';
import {
  createDoctorSchema,
  createLeaveSchema,
  listDoctorsQuerySchema,
  replaceScheduleSchema,
  slotsQuerySchema,
  updateDoctorSchema,
  type CreateDoctorInput,
  type CreateLeaveInput,
  type ReplaceScheduleInput,
  type UpdateDoctorInput,
} from './doctors.schemas.js';
import { DoctorsService } from './doctors.service.js';
import { SlotsService } from './slots.service.js';

@Controller()
export class DoctorsController {
  constructor(
    private readonly doctors: DoctorsService,
    private readonly slots: SlotsService,
  ) {}

  @Get('specialties')
  @Can(DoctorPolicy, 'view')
  specialties() {
    return this.doctors.specialties();
  }

  @Get('doctors')
  @Can(DoctorPolicy, 'view')
  list(@Query({ schema: listDoctorsQuerySchema }) query: z.infer<typeof listDoctorsQuerySchema>) {
    return this.doctors.list(query.includeInactive);
  }

  @Get('doctors/:id')
  @Can(DoctorPolicy, 'view')
  get(@Param('id', { schema: idParamSchema }) id: string) {
    return this.doctors.get(id);
  }

  @Get('doctors/:id/slots')
  @Can(DoctorPolicy, 'view')
  daySlots(@Param('id', { schema: idParamSchema }) id: string, @Query({ schema: slotsQuerySchema }) query: z.infer<typeof slotsQuerySchema>) {
    return this.slots.forDay(id, query.date);
  }

  @Post('doctors')
  @Can(DoctorPolicy, 'manage')
  create(@Body({ schema: createDoctorSchema }) body: CreateDoctorInput) {
    return this.doctors.create(body);
  }

  @Patch('doctors/:id')
  @Can(DoctorPolicy, 'manage')
  update(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: updateDoctorSchema }) body: UpdateDoctorInput) {
    return this.doctors.update(id, body);
  }

  @Put('doctors/:id/schedule')
  @Can(DoctorPolicy, 'manage')
  replaceSchedule(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: replaceScheduleSchema }) body: ReplaceScheduleInput) {
    return this.doctors.replaceSchedule(id, body);
  }

  @Post('doctors/:id/leaves')
  @Can(DoctorPolicy, 'manageLeaves')
  addLeave(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: createLeaveSchema }) body: CreateLeaveInput) {
    return this.doctors.addLeave(id, body);
  }

  @Delete('doctors/:id/leaves/:leaveId')
  @HttpCode(204)
  @Can(DoctorPolicy, 'manageLeaves')
  async removeLeave(@Param('id', { schema: idParamSchema }) id: string, @Param('leaveId', { schema: idParamSchema }) leaveId: string) {
    await this.doctors.removeLeave(id, leaveId);
  }
}
