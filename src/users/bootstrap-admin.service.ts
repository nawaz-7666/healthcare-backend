import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { AuditService } from '../audit/audit.service.js';
import { env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * Creates the very first administrator on a brand-new (production) database.
 * Runs only when BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD are set AND no user exists yet,
 * so it can never overwrite or add accounts afterwards. Remove both variables after the first sign-in.
 */
@Injectable()
export class BootstrapAdminService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BootstrapAdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordHasher: PasswordHasher,
    private readonly audit: AuditService,
  ) {}

  async onApplicationBootstrap() {
    const email = env.BOOTSTRAP_ADMIN_EMAIL;
    const password = env.BOOTSTRAP_ADMIN_PASSWORD;
    if (!email || !password) return;

    if ((await this.prisma.user.count()) > 0) {
      this.logger.warn('BOOTSTRAP_ADMIN_* is set but users already exist: nothing created. Remove these variables.');
      return;
    }

    const admin = await this.prisma.user.create({
      data: {
        email: email.toLowerCase(),
        fullName: 'Administrator',
        role: 'ADMIN',
        passwordHash: await this.passwordHasher.hash(password),
      },
    });
    await this.audit.record({
      action: 'CREATE',
      entityType: 'User',
      entityId: admin.id,
      metadata: { reason: 'bootstrap-admin', email: admin.email },
    });
    this.logger.warn(`Created the initial administrator ${admin.email}. Remove BOOTSTRAP_ADMIN_PASSWORD now.`);
  }
}
