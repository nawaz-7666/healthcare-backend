import { Body, Controller, Get, Put } from '@nestjs/common';
import { Can, Policy, type PolicyBefore } from '@nestjs/authorization';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth-user.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Hospital details printed on bills, reports and prescriptions. */
const DEFAULT_PROFILE = {
  name: 'Vithara HealthCare',
  tagline: null,
  addressLine: null,
  city: null,
  state: null,
  pincode: null,
  phone: null,
  email: null,
  gstin: null,
  registrationNumber: null,
};

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable();

export const hospitalProfileSchema = z.object({
  name: z.string().trim().min(2).max(120),
  tagline: text(150),
  addressLine: text(250),
  city: text(100),
  state: text(100),
  pincode: z
    .string()
    .trim()
    .transform((v) => (v === '' ? null : v))
    .pipe(z.string().regex(/^[1-9]\d{5}$/, 'Enter a valid 6-digit PIN code').nullable()),
  phone: text(40),
  email: z
    .string()
    .trim()
    .transform((v) => (v === '' ? null : v))
    .pipe(z.email().nullable()),
  /** 15-character GST number, e.g. 27ABCDE1234F1Z5 */
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .transform((v) => (v === '' ? null : v))
    .pipe(z.string().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Enter a valid 15-character GSTIN').nullable()),
  registrationNumber: text(80),
});

@Policy()
export class SettingsPolicy implements PolicyBefore<AuthUser> {
  before(user: AuthUser | null) {
    if (user?.role === 'ADMIN') return true;
  }
  manage(_user: AuthUser | null) {
    return false;
  }
}

@Controller('settings')
export class SettingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('hospital-profile')
  @Can.Anyone()
  async hospitalProfile() {
    const row = await this.prisma.hospitalSetting.findUnique({ where: { key: 'hospital.profile' } });
    return { ...DEFAULT_PROFILE, ...(row?.value as object | null) };
  }

  @Put('hospital-profile')
  @Can(SettingsPolicy, 'manage')
  async updateHospitalProfile(@Body({ schema: hospitalProfileSchema }) body: z.infer<typeof hospitalProfileSchema>) {
    await this.prisma.hospitalSetting.upsert({
      where: { key: 'hospital.profile' },
      create: { key: 'hospital.profile', value: body },
      update: { value: body },
    });
    await this.audit.record({ action: 'UPDATE', entityType: 'HospitalSetting', entityId: 'hospital.profile' });
    return this.hospitalProfile();
  }
}
