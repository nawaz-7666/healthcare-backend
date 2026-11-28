import { Injectable, Logger } from '@nestjs/common';
import type { AuditAction } from '../generated/prisma/enums.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface AuditEntry {
  action: AuditAction;
  entityType: string;
  entityId?: string | null;
  userId?: string | null;
  patientId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Prisma.InputJsonValue;
}

/**
 * Writes to the append-only audit_logs table (a database trigger blocks updates and deletes).
 * Every read or write of patient data must call this.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntry) {
    try {
      await this.prisma.auditLog.create({ data: entry });
    } catch (error) {
      // Never lose the fact that auditing failed: log it, then fail the request.
      this.logger.error(`Failed to write audit log for ${entry.action} ${entry.entityType}`, error as Error);
      throw error;
    }
  }
}
