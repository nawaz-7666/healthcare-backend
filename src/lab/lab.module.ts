import { Module } from '@nestjs/common';
import { LabController } from './lab.controller.js';
import { LabPolicy } from './lab.policy.js';
import { LabService } from './lab.service.js';

@Module({
  controllers: [LabController],
  providers: [LabService, LabPolicy],
  exports: [LabService],
})
export class LabModule {}
