import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { istToday, parseDateOnly } from '../common/dates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MailService } from './mail.service.js';

const fmtDate = (d: Date) => new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d);
const fmtTime = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'pm' : 'am'}`;
};

async function hospitalName(prisma: PrismaService) {
  const row = await prisma.hospitalSetting.findUnique({ where: { key: 'hospital.profile' } });
  const p = (row?.value ?? {}) as { name?: string; phone?: string | null; addressLine?: string | null; city?: string | null };
  return { name: p.name ?? 'Vithara HealthCare', phone: p.phone ?? null, address: [p.addressLine, p.city].filter(Boolean).join(', ') };
}

@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  /** Confirmation right after an online booking (best effort: a failure never cancels the booking). */
  async sendBookingConfirmation(appointmentId: string) {
    const a = await this.prisma.appointment.findUnique({ where: { id: appointmentId }, include: { doctor: { include: { specialty: true } } } });
    if (!a?.bookingEmail) return;
    const h = await hospitalName(this.prisma);
    await this.mail.send({
      to: a.bookingEmail,
      subject: `Appointment confirmed — ${fmtDate(a.date)}, ${fmtTime(a.startTime)}`,
      text: [
        `Dear ${a.bookingName},`,
        '',
        `Your appointment at ${h.name} is confirmed.`,
        '',
        `Doctor: ${a.doctor.fullName} (${a.doctor.specialty.name})`,
        `Date: ${fmtDate(a.date)}`,
        `Time: ${fmtTime(a.startTime)}`,
        `Token number: ${a.tokenNumber}`,
        `Booking reference: ${a.id.slice(0, 8).toUpperCase()}`,
        '',
        'Please arrive 10 minutes early.',
        h.phone ? `To cancel or change, call ${h.phone}.` : 'To cancel or change, please call the hospital.',
        h.address,
      ].join('\n'),
    });
  }

  /** Emails everyone booked for tomorrow who has not had a reminder yet. Safe to run more than once a day. */
  async sendTomorrowReminders() {
    const tomorrow = parseDateOnly(istToday(1));
    const appointments = await this.prisma.appointment.findMany({
      where: { date: tomorrow, status: 'BOOKED', reminderSentAt: null },
      include: { doctor: { include: { specialty: true } }, patient: { select: { email: true } } },
    });
    if (!this.mail.enabled) {
      // Nothing is marked as reminded, so these go out once email is configured.
      const summary = { date: istToday(1), due: appointments.length, sent: 0, skipped: appointments.length, failed: 0, emailEnabled: false };
      this.logger.warn(`Appointment reminders not sent: email is not configured (${appointments.length} due)`);
      return summary;
    }
    const h = await hospitalName(this.prisma);
    let sent = 0;
    let skipped = 0;
    let failed = 0;
    for (const a of appointments) {
      const to = a.bookingEmail ?? a.patient?.email;
      if (!to) {
        skipped++;
        continue;
      }
      const ok = await this.mail.send({
        to,
        subject: `Reminder: appointment tomorrow at ${fmtTime(a.startTime)} — ${h.name}`,
        text: [
          `Dear ${a.bookingName},`,
          '',
          `This is a reminder of your appointment tomorrow at ${h.name}.`,
          '',
          `Doctor: ${a.doctor.fullName} (${a.doctor.specialty.name})`,
          `Date: ${fmtDate(a.date)}`,
          `Time: ${fmtTime(a.startTime)}`,
          `Token number: ${a.tokenNumber}`,
          '',
          h.phone ? `If you cannot come, please call ${h.phone}.` : 'If you cannot come, please call the hospital.',
          h.address,
        ].join('\n'),
      });
      if (ok) {
        sent++;
        await this.prisma.appointment.update({ where: { id: a.id }, data: { reminderSentAt: new Date() } });
      } else failed++;
    }
    const summary = { date: istToday(1), due: appointments.length, sent, skipped, failed, emailEnabled: this.mail.enabled };
    this.logger.log(`Appointment reminders: ${JSON.stringify(summary)}`);
    await this.audit.record({ action: 'UPDATE', entityType: 'ReminderJob', userId: null, metadata: summary });
    return summary;
  }
}
