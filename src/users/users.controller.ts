import { Controller, Get } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { StaffPolicy } from './staff.policy.js';
import { StaffUsersService } from './staff-users.service.js';

@Controller('users')
export class UsersController {
  constructor(private readonly users: StaffUsersService) {}

  @Get()
  @Can(StaffPolicy, 'list')
  list() {
    return this.users.list();
  }
}
