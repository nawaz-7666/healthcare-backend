import { Injectable, Logger } from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { requestContext } from '../common/request-context.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { AuditAction } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface AuditEntry {
  action: AuditAction;
  entityType: string;
  entityId?: string | null;
  /** Defaults to the signed-in user (null for public requests). */
  userId?: string | null;
  patientId?: string | null;
  metadata?: Prisma.InputJsonValue;
}

/**
 * Writes to the append-only audit_logs table (a database trigger blocks updates and deletes).
 * Every read or write of patient data must call this. The acting user, client IP and browser
 * are filled in automatically from the current request.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authContext: AuthenticationContext,
  ) {}

  async record(entry: AuditEntry, db: Pick<PrismaService, 'auditLog'> | Prisma.TransactionClient = this.prisma) {
    const meta = requestContext.getStore();
    const data = {
      ...entry,
      userId: entry.userId !== undefined ? entry.userId : (this.authContext.user?.id ?? null),
      ipAddress: meta?.ipAddress ?? null,
      userAgent: meta?.userAgent ?? null,
    };
    try {
      await db.auditLog.create({ data });
    } catch (error) {
      // Never lose the fact that auditing failed: log it, then fail the request.
      this.logger.error(`Failed to write audit log for ${entry.action} ${entry.entityType}`, error as Error);
      throw error;
    }
  }
}
