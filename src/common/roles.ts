import type { AuthUser } from '../auth/auth-user.js';
import type { Role } from '../generated/prisma/enums.js';

export function hasRole(user: AuthUser | null, ...roles: Role[]): user is AuthUser {
  return !!user && roles.includes(user.role);
}

/** Every staff role. */
export const ALL_STAFF: Role[] = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'NURSE', 'LAB_TECH', 'ACCOUNTANT', 'PHARMACIST'];
