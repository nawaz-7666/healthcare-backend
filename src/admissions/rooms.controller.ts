import { Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { idParamSchema } from '../users/users.schemas.js';
import { AdmissionPolicy } from './admission.policy.js';

const paise = z.number().int().min(0).max(100_000_000);
const bedNumber = z.string().trim().toUpperCase().min(1).max(20).regex(/^[A-Z0-9-]+$/, 'Letters, numbers and dashes only');

const createRoomSchema = z.object({
  roomNumber: z.string().trim().toUpperCase().min(1).max(20),
  type: z.enum(['GENERAL', 'SEMI_PRIVATE', 'PRIVATE']),
  floor: z.number().int().min(-5).max(100).nullable().optional(),
  dailyCharge: paise,
  nursingChargePerDay: paise.default(0),
  beds: z.array(bedNumber).min(1, 'Add at least one bed').max(40),
});
const updateRoomSchema = z
  .object({
    type: z.enum(['GENERAL', 'SEMI_PRIVATE', 'PRIVATE']),
    floor: z.number().int().min(-5).max(100).nullable(),
    dailyCharge: paise,
    nursingChargePerDay: paise,
    isActive: z.boolean(),
  })
  .partial();
const addBedSchema = z.object({ bedNumber });

/**
 * Rooms, beds and their daily charges (administrators).
 * Price changes apply to new admissions and bed changes only: existing stays keep the rate they started with.
 */
@Controller('rooms')
export class RoomsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Can(AdmissionPolicy, 'view')
  list() {
    return this.prisma.room.findMany({ orderBy: { roomNumber: 'asc' }, include: { beds: { orderBy: { bedNumber: 'asc' } } } });
  }

  @Post()
  @Can(AdmissionPolicy, 'manageRooms')
  async create(@Body({ schema: createRoomSchema }) body: z.infer<typeof createRoomSchema>) {
    const { beds, ...data } = body;
    if (new Set(beds).size !== beds.length) throw new ConflictException('Bed numbers must be unique');
    const room = await this.prisma.room.create({ data: { ...data, beds: { create: beds.map((b) => ({ bedNumber: b })) } }, include: { beds: true } });
    await this.audit.record({ action: 'CREATE', entityType: 'Room', entityId: room.id, metadata: { roomNumber: room.roomNumber, beds: beds.length } });
    return room;
  }

  @Patch(':id')
  @Can(AdmissionPolicy, 'manageRooms')
  async update(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: updateRoomSchema }) body: z.infer<typeof updateRoomSchema>) {
    if (body.isActive === false) {
      const occupied = await this.prisma.bed.count({ where: { roomId: id, status: 'OCCUPIED' } });
      if (occupied) throw new ConflictException('Move the patients out of this room before closing it');
    }
    const room = await this.prisma.room.update({ where: { id }, data: body, include: { beds: true } });
    await this.audit.record({ action: 'UPDATE', entityType: 'Room', entityId: id, metadata: { fields: Object.keys(body) } });
    return room;
  }

  @Post(':id/beds')
  @Can(AdmissionPolicy, 'manageRooms')
  async addBed(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: addBedSchema }) body: z.infer<typeof addBedSchema>) {
    if (!(await this.prisma.room.count({ where: { id } }))) throw new NotFoundException('Room not found');
    const bed = await this.prisma.bed.create({ data: { roomId: id, bedNumber: body.bedNumber } });
    await this.audit.record({ action: 'CREATE', entityType: 'Bed', entityId: bed.id, metadata: { bedNumber: bed.bedNumber } });
    return bed;
  }

  /** Only a bed that was never used can be deleted; otherwise mark it under maintenance. */
  @Delete('beds/:bedId')
  @HttpCode(204)
  @Can(AdmissionPolicy, 'manageRooms')
  async removeBed(@Param('bedId', { schema: idParamSchema }) bedId: string) {
    const used = await this.prisma.bedAssignment.count({ where: { bedId } });
    if (used) throw new ConflictException('This bed has patient history and cannot be deleted. Mark it under maintenance instead.');
    await this.prisma.bed.delete({ where: { id: bedId } });
    await this.audit.record({ action: 'DELETE', entityType: 'Bed', entityId: bedId });
  }
}
