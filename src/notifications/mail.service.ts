import { Injectable, Logger } from '@nestjs/common';
import { env } from '../config/env.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Sends email through the Resend HTTP API. Emails contain appointment logistics only — never diagnoses or results.
 * Without RESEND_API_KEY / MAIL_FROM, nothing is sent and the attempt is logged.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  get enabled() {
    return !!env.RESEND_API_KEY && !!env.MAIL_FROM;
  }

  async send(message: MailMessage): Promise<boolean> {
    if (!this.enabled) {
      this.logger.warn(`Email disabled (no RESEND_API_KEY/MAIL_FROM): skipped "${message.subject}"`);
      return false;
    }
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: env.MAIL_FROM,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">${escapeHtml(message.text).replace(/\n/g, '<br>')}</div>`,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        this.logger.error(`Resend refused the email (${response.status}): ${(await response.text()).slice(0, 300)}`);
        return false;
      }
      return true;
    } catch (error) {
      this.logger.error('Could not reach the email service', error as Error);
      return false;
    }
  }
}
