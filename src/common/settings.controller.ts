import { Controller, Get } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { PrismaService } from '../prisma/prisma.service.js';

/** Hospital details printed on bills and reports. Edit them in the hospital_settings table ('hospital.profile'). */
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

@Controller('settings')
export class SettingsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('hospital-profile')
  @Can.Anyone()
  async hospitalProfile() {
    const row = await this.prisma.hospitalSetting.findUnique({ where: { key: 'hospital.profile' } });
    return { ...DEFAULT_PROFILE, ...(row?.value as object | null) };
  }
}
