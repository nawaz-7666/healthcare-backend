import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { istYear } from './dates.js';

type Db = PrismaService | Prisma.TransactionClient;

/** Gap-free-ish, human-readable numbers (UHID, bill numbers...) from an atomic counter per name and year. */
@Injectable()
export class SequenceService {
  constructor(private readonly prisma: PrismaService) {}

  /** Atomically increments and returns the counter (safe under concurrent requests). */
  async next(name: string, db: Db = this.prisma): Promise<number> {
    const rows = await db.$queryRaw<{ value: number }[]>`
      INSERT INTO "sequences" ("name", "value") VALUES (${name}, 1)
      ON CONFLICT ("name") DO UPDATE SET "value" = "sequences"."value" + 1
      RETURNING "value"`;
    return Number(rows[0].value);
  }

  /** e.g. VH-2026-000042 */
  async nextUhid(db: Db = this.prisma): Promise<string> {
    const year = istYear();
    const n = await this.next(`UHID-${year}`, db);
    return `VH-${year}-${String(n).padStart(6, '0')}`;
  }

  /** e.g. nextNumber('BILL') → BILL-2026-000001, nextNumber('IPD', 4) → IPD-2026-0001 */
  async nextNumber(prefix: 'BILL' | 'RCPT' | 'LAB' | 'IPD', pad = 6, db: Db = this.prisma): Promise<string> {
    const year = istYear();
    const n = await this.next(`${prefix}-${year}`, db);
    return `${prefix}-${year}-${String(n).padStart(pad, '0')}`;
  }
}
