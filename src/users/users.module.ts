import { Module } from '@nestjs/common';
import { StaffPolicy } from './staff.policy.js';
import { StaffUsersService } from './staff-users.service.js';
import { UsersController } from './users.controller.js';

@Module({
  controllers: [UsersController],
  providers: [StaffUsersService, StaffPolicy],
  exports: [StaffUsersService],
})
export class UsersModule {}
