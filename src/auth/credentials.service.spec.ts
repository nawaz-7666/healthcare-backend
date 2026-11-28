import { PasswordHasher } from '@nestjs/authentication';
import type { StaffUsersService } from '../users/staff-users.service.js';
import type { AuthUser } from './auth-user.js';
import { CredentialsService } from './credentials.service.js';

const nurse: AuthUser = { id: 'n1', email: 'nurse@vithara.test', fullName: 'Neha', role: 'NURSE', doctorId: null, mustChangePassword: false };

describe('CredentialsService', () => {
  const hasher = new PasswordHasher({ logN: 10 }); // cheap cost for tests
  let users: { findCredentials: ReturnType<typeof vi.fn>; updatePasswordHash: ReturnType<typeof vi.fn> };
  let service: CredentialsService;

  beforeEach(async () => {
    const passwordHash = await hasher.hash('correct horse battery');
    users = {
      findCredentials: vi.fn(async (email: string) => (email === nurse.email ? { user: nurse, passwordHash } : null)),
      updatePasswordHash: vi.fn(),
    };
    service = new CredentialsService(users as unknown as StaffUsersService, hasher);
  });

  it('returns the user for the right password', async () => {
    await expect(service.verify(nurse.email, 'correct horse battery')).resolves.toEqual(nurse);
  });

  it('returns null for a wrong password', async () => {
    await expect(service.verify(nurse.email, 'wrong')).resolves.toBeNull();
  });

  it('returns null for an unknown email and still runs a hash check', async () => {
    const verify = vi.spyOn(hasher, 'verify');
    await expect(service.verify('nobody@vithara.test', 'whatever')).resolves.toBeNull();
    expect(verify).toHaveBeenCalledWith('whatever', undefined);
  });
});
