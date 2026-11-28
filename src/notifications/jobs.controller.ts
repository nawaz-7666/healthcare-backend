import { Controller, ForbiddenException, Headers, HttpCode, NotFoundException, Post } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { createHash, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';
import { RemindersService } from './reminders.service.js';

const digest = (s: string) => createHash('sha256').update(s).digest();

/**
 * Endpoints for scheduled jobs. The free Render server sleeps when idle, so a GitHub Actions schedule
 * calls these with the shared CRON_SECRET in the X-Job-Token header.
 */
@Public()
@SkipThrottle()
@Controller('jobs')
export class JobsController {
  constructor(private readonly reminders: RemindersService) {}

  @Post('appointment-reminders')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  async appointmentReminders(@Headers('x-job-token') token: string | undefined) {
    if (!env.CRON_SECRET) throw new NotFoundException();
    if (!token || !timingSafeEqual(digest(token), digest(env.CRON_SECRET))) throw new ForbiddenException('Invalid job token');
    return this.reminders.sendTomorrowReminders();
  }
}
