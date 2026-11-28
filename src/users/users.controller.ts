import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { AuthUser } from '../auth/auth-user.js';
import { StaffPolicy } from './staff.policy.js';
import { StaffUsersService } from './staff-users.service.js';
import {
  createStaffSchema,
  idParamSchema,
  resetPasswordSchema,
  updateStaffSchema,
  type CreateStaffInput,
  type ResetPasswordInput,
  type UpdateStaffInput,
} from './users.schemas.js';

/** Staff account management (administrators). */
@Controller('users')
export class UsersController {
  constructor(private readonly users: StaffUsersService) {}

  @Get()
  @Can(StaffPolicy, 'list')
  list() {
    return this.users.list();
  }

  @Post()
  @Can(StaffPolicy, 'manage')
  create(@Body({ schema: createStaffSchema }) body: CreateStaffInput) {
    return this.users.create(body);
  }

  @Patch(':id')
  @Can(StaffPolicy, 'manage')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id', { schema: idParamSchema }) id: string,
    @Body({ schema: updateStaffSchema }) body: UpdateStaffInput,
  ) {
    return this.users.update(actor, id, body);
  }

  @Post(':id/reset-password')
  @HttpCode(204)
  @Can(StaffPolicy, 'manage')
  async resetPassword(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: resetPasswordSchema }) body: ResetPasswordInput) {
    await this.users.resetPassword(id, body.temporaryPassword);
  }
}
