import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { AuditService } from '../audit/audit.service.js';
import { parseDateOnly } from '../common/dates.js';
import { SequenceService } from '../common/sequence.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { autoFlag, formatRange, orderStatusFrom } from './lab-flags.js';
import type { CreateLabTestInput, CreateOrderInput, EnterResultsInput, ListOrdersQuery, UpdateLabTestInput } from './lab.schemas.js';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const orderInclude = {
  patient: { select: { id: true, uhid: true, firstName: true, lastName: true, gender: true, dateOfBirth: true, phone: true } },
  orderedByDoctor: { select: { id: true, fullName: true } },
  admission: { select: { id: true, admissionNumber: true } },
  items: {
    orderBy: { labTest: { name: 'asc' } },
    include: {
      labTest: { include: { parameters: { where: { sortOrder: { lt: 1000 } }, orderBy: { sortOrder: 'asc' } } } },
      results: { orderBy: { recordedAt: 'asc' } },
    },
  },
} satisfies Prisma.LabOrderInclude;

@Injectable()
export class LabService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequences: SequenceService,
    private readonly audit: AuditService,
    private readonly authContext: AuthenticationContext,
  ) {}

  // ── Catalog ──

  catalog(includeInactive: boolean) {
    return this.prisma.labTest.findMany({
      where: includeInactive ? {} : { isActive: true },
      // Parameters with sortOrder >= 1000 are retired ones kept only because old results point to them.
      include: { parameters: { where: { sortOrder: { lt: 1000 } }, orderBy: { sortOrder: 'asc' } } },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
  }

  async createTest({ parameters, ...data }: CreateLabTestInput) {
    const test = await this.prisma.labTest.create({
      data: { ...data, parameters: { create: parameters.map((p, i) => ({ ...p, sortOrder: i })) } },
      include: { parameters: { orderBy: { sortOrder: 'asc' } } },
    });
    await this.audit.record({ action: 'CREATE', entityType: 'LabTest', entityId: test.id, metadata: { code: test.code, price: test.price } });
    return test;
  }

  async updateTest(id: string, { parameters, ...data }: UpdateLabTestInput) {
    if (!(await this.prisma.labTest.count({ where: { id } }))) throw new NotFoundException('Test not found');
    const test = await this.prisma.$transaction(async (tx) => {
      if (parameters) {
        // Keep parameters that already have results (history must stay intact); replace the rest.
        const used = await tx.labResult.findMany({ where: { parameter: { labTestId: id } }, select: { parameterId: true }, distinct: ['parameterId'] });
        const usedIds = new Set(used.map((u) => u.parameterId));
        const existing = await tx.labTestParameter.findMany({ where: { labTestId: id } });
        // Unused old parameters are deleted; used ones are kept but moved to the end (hidden from new entry by sortOrder >= 1000).
        await tx.labTestParameter.deleteMany({ where: { labTestId: id, id: { notIn: [...usedIds].filter(Boolean) as string[] } } });
        for (const p of existing.filter((e) => usedIds.has(e.id))) {
          await tx.labTestParameter.update({ where: { id: p.id }, data: { sortOrder: 1000 + p.sortOrder } });
        }
        await tx.labTestParameter.createMany({ data: parameters.map((p, i) => ({ ...p, labTestId: id, sortOrder: i })) });
      }
      return tx.labTest.update({ where: { id }, data, include: { parameters: { where: { sortOrder: { lt: 1000 } }, orderBy: { sortOrder: 'asc' } } } });
    });
    await this.audit.record({ action: 'UPDATE', entityType: 'LabTest', entityId: id, metadata: { fields: Object.keys(data), parameters: !!parameters } });
    return test;
  }

  // ── Orders ──

  async createOrder(input: CreateOrderInput) {
    const user = this.authContext.requireUser();
    const patient = await this.prisma.patient.findFirst({ where: { id: input.patientId, isActive: true }, select: { id: true } });
    if (!patient) throw new NotFoundException('Patient not found');
    if (input.admissionId) {
      const admission = await this.prisma.admission.findUnique({ where: { id: input.admissionId }, select: { patientId: true } });
      if (admission?.patientId !== input.patientId) throw new BadRequestException('The admission belongs to another patient');
    }
    const tests = await this.prisma.labTest.findMany({ where: { id: { in: input.labTestIds }, isActive: true } });
    if (tests.length !== new Set(input.labTestIds).size) throw new BadRequestException('One or more tests are not available');
    const orderedByDoctorId = input.orderedByDoctorId ?? (user.role === 'DOCTOR' ? user.doctorId : null);

    const order = await this.prisma.$transaction(async (tx) => {
      const created = await tx.labOrder.create({
        data: {
          orderNumber: await this.sequences.nextNumber('LAB', 6, tx),
          patientId: input.patientId,
          orderedByDoctorId,
          admissionId: input.admissionId ?? null,
          visitId: input.visitId ?? null,
          notes: input.notes ?? null,
          createdById: user.id,
          items: { create: tests.map((t) => ({ labTestId: t.id, price: t.price })) },
        },
        include: orderInclude,
      });
      await this.audit.record({ action: 'CREATE', entityType: 'LabOrder', entityId: created.id, patientId: input.patientId, metadata: { tests: tests.map((t) => t.code) } }, tx);
      return created;
    });
    return order;
  }

  async listOrders({ date, status, patientId, admissionId }: ListOrdersQuery) {
    const where: Prisma.LabOrderWhereInput = {
      ...(status && { status }),
      ...(patientId && { patientId }),
      ...(admissionId && { admissionId }),
      ...(date && {
        orderedAt: {
          gte: new Date(parseDateOnly(date).getTime() - IST_OFFSET_MS),
          lt: new Date(parseDateOnly(date).getTime() - IST_OFFSET_MS + 24 * 3600 * 1000),
        },
      }),
    };
    const orders = await this.prisma.labOrder.findMany({ where, include: orderInclude, orderBy: { orderedAt: 'desc' }, take: 300 });
    await this.audit.record({ action: 'READ', entityType: 'LabOrderList', metadata: { date: date ?? null, status: status ?? null, patientId: patientId ?? null, results: orders.length } });
    return orders;
  }

  async getOrder(id: string) {
    const order = await this.prisma.labOrder.findUnique({ where: { id }, include: orderInclude });
    if (!order) throw new NotFoundException('Lab order not found');
    await this.audit.record({ action: 'READ', entityType: 'LabOrder', entityId: id, patientId: order.patientId });
    return order;
  }

  async collectSample(orderId: string, itemId: string) {
    const item = await this.findItem(orderId, itemId);
    const updated = await this.prisma.labOrderItem.updateMany({
      where: { id: itemId, status: 'ORDERED' },
      data: { status: 'SAMPLE_COLLECTED', sampleCollectedAt: new Date() },
    });
    if (!updated.count) throw new ConflictException('The sample for this test was already collected');
    await this.syncOrderStatus(orderId);
    await this.audit.record({ action: 'UPDATE', entityType: 'LabOrderItem', entityId: itemId, patientId: item.labOrder.patientId, metadata: { change: 'sample-collected' } });
    return this.getOrder(orderId);
  }

  async enterResults(orderId: string, itemId: string, input: EnterResultsInput) {
    const user = this.authContext.requireUser();
    const item = await this.findItem(orderId, itemId);
    if (item.status === 'CANCELLED') throw new ConflictException('This test was cancelled');
    if (item.status === 'COMPLETED') throw new ConflictException('Results were already entered for this test');
    if (item.status === 'ORDERED') throw new ConflictException('Collect the sample before entering results');
    const params = new Map(item.labTest.parameters.map((p) => [p.id, p]));
    for (const r of input.results) {
      if (!params.has(r.parameterId)) throw new BadRequestException('A result field does not belong to this test');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.labResult.createMany({
        data: input.results.map((r) => {
          const p = params.get(r.parameterId)!;
          const low = p.refLow == null ? null : Number(p.refLow);
          const high = p.refHigh == null ? null : Number(p.refHigh);
          return {
            labOrderItemId: itemId,
            parameterId: p.id,
            parameterName: p.name,
            value: r.value,
            unit: p.unit,
            referenceRange: formatRange({ refLow: low, refHigh: high, referenceText: p.referenceText }),
            flag: r.flag ?? autoFlag(r.value, low, high),
          };
        }),
      });
      await tx.labOrderItem.update({ where: { id: itemId }, data: { status: 'COMPLETED', completedAt: new Date(), performedById: user.id, verifiedById: user.id } });
      await this.audit.record({ action: 'CREATE', entityType: 'LabResult', entityId: itemId, patientId: item.labOrder.patientId, metadata: { test: item.labTest.code, values: input.results.length } }, tx);
    });
    await this.syncOrderStatus(orderId);
    return this.getOrder(orderId);
  }

  async cancelItem(orderId: string, itemId: string) {
    const item = await this.findItem(orderId, itemId);
    if (item.status === 'COMPLETED') throw new ConflictException('A completed test cannot be cancelled');
    const billed = await this.prisma.billItem.count({ where: { sourceType: 'LabOrderItem', sourceId: itemId, bill: { status: { not: 'CANCELLED' } } } });
    if (billed) throw new ConflictException('This test is already on a bill. Remove it from the bill first.');
    await this.prisma.labOrderItem.update({ where: { id: itemId }, data: { status: 'CANCELLED' } });
    await this.syncOrderStatus(orderId);
    await this.audit.record({ action: 'UPDATE', entityType: 'LabOrderItem', entityId: itemId, patientId: item.labOrder.patientId, metadata: { change: 'cancelled' } });
    return this.getOrder(orderId);
  }

  // ── helpers ──

  private async findItem(orderId: string, itemId: string) {
    const item = await this.prisma.labOrderItem.findFirst({
      where: { id: itemId, labOrderId: orderId },
      include: { labOrder: { select: { patientId: true } }, labTest: { include: { parameters: true } } },
    });
    if (!item) throw new NotFoundException('Test not found in this order');
    return item;
  }

  private async syncOrderStatus(orderId: string) {
    const items = await this.prisma.labOrderItem.findMany({ where: { labOrderId: orderId }, select: { status: true } });
    await this.prisma.labOrder.update({ where: { id: orderId }, data: { status: orderStatusFrom(items.map((i) => i.status)) } });
  }
}

