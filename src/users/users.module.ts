import { Module } from '@nestjs/common';
import { BootstrapAdminService } from './bootstrap-admin.service.js';
import { StaffPolicy } from './staff.policy.js';
import { StaffUsersService } from './staff-users.service.js';
import { UsersController } from './users.controller.js';

@Module({
  controllers: [UsersController],
  providers: [StaffUsersService, StaffPolicy, BootstrapAdminService],
  exports: [StaffUsersService],
})
export class UsersModule {}
