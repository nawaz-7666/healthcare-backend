import type { Role } from '../generated/prisma/enums.js';

/** The signed-in staff member, loaded fresh from the database on every request. */
export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  doctorId: string | null;
  /** True until the user replaces a temporary password; most routes are blocked meanwhile. */
  mustChangePassword: boolean;
}

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AuthUser;
    refreshTokens: false;
  }
}
