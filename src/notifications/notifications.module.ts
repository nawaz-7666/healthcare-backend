import { Global, Module } from '@nestjs/common';
import { JobsController } from './jobs.controller.js';
import { MailService } from './mail.service.js';
import { RemindersService } from './reminders.service.js';

@Global()
@Module({
  controllers: [JobsController],
  providers: [MailService, RemindersService],
  exports: [MailService, RemindersService],
})
export class NotificationsModule {}
