import { PasswordHasher, TokenService } from '@nestjs/authentication';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { AuditService } from '../src/audit/audit.service.js';
import type { AuthUser } from '../src/auth/auth-user.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { StaffUsersService } from '../src/users/staff-users.service.js';

/**
 * Boots the real app (guards, validation, rate limits, helmet) with an in-memory user store,
 * so it needs no database.
 */
describe('API (e2e)', () => {
  let app: NestExpressApplication;
  const hasher = new PasswordHasher({ logN: 10 });
  const audit = { record: vi.fn() };
  /** Session version per user id (missing = 0). */
  const versions = new Map<string, number>();
  const PASSWORD = 'test-password-123';

  const accounts: AuthUser[] = [
    { id: '00000000-0000-0000-0000-000000000001', email: 'admin@vithara.test', fullName: 'Admin', role: 'ADMIN', doctorId: null, mustChangePassword: false },
    { id: '00000000-0000-0000-0000-000000000002', email: 'nurse@vithara.test', fullName: 'Nurse', role: 'NURSE', doctorId: null, mustChangePassword: false },
    { id: '00000000-0000-0000-0000-000000000003', email: 'new@vithara.test', fullName: 'New', role: 'ADMIN', doctorId: null, mustChangePassword: true },
  ];

  beforeAll(async () => {
    const passwordHash = await hasher.hash(PASSWORD);
    const users: Partial<StaffUsersService> = {
      findAuthUserById: async (id) => accounts.find((a) => a.id === id) ?? null,
      findForToken: async (id, sv) => {
        const user = accounts.find((a) => a.id === id);
        return user && (versions.get(id) ?? 0) === sv ? user : null;
      },
      sessionVersion: async (id) => versions.get(id) ?? 0,
      signOutEverywhere: async (id) => {
        versions.set(id, (versions.get(id) ?? 0) + 1);
        return versions.get(id)!;
      },
      findCredentials: async (email) => {
        const user = accounts.find((a) => a.email === email);
        return user ? { user, passwordHash } : null;
      },
      updatePasswordHash: async () => undefined,
      recordLogin: async () => undefined,
      setPassword: async (id) => {
        versions.set(id, (versions.get(id) ?? 0) + 1);
        return versions.get(id)!;
      },
      list: (async () => []) as never,
    };

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({ $queryRaw: vi.fn(), $disconnect: vi.fn() })
      .overrideProvider(StaffUsersService)
      .useValue(users)
      .overrideProvider(AuditService)
      .useValue(audit)
      .overrideProvider(PasswordHasher)
      .useValue(hasher)
      .compile();

    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const login = (email: string, password = PASSWORD) =>
    request(app.getHttpServer()).post('/api/auth/login').send({ email, password });

  it('GET /api/health is public', async () => {
    await request(app.getHttpServer()).get('/api/health').expect(200, { status: 'ok' });
  });

  it('marks API responses as not cacheable and sends security headers', async () => {
    const res = await request(app.getHttpServer()).get('/api/health');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
  });

  it('GET /api/auth/me needs a token', async () => {
    await request(app.getHttpServer()).get('/api/auth/me').expect(401);
  });

  it('rejects malformed login input with 400', async () => {
    await request(app.getHttpServer()).post('/api/auth/login').send({ email: 'not-an-email' }).expect(400);
  });

  it('rejects a wrong password with 401 and audits it', async () => {
    await login('admin@vithara.test', 'wrong-password').expect(401);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'LOGIN_FAILED' }));
  });

  it('signs in, returns the user, and enforces roles', async () => {
    const admin = await login('admin@vithara.test').expect(200);
    expect(admin.body.user).toMatchObject({ email: 'admin@vithara.test', role: 'ADMIN' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'LOGIN', userId: accounts[0].id }));

    const adminToken = admin.body.accessToken as string;
    await request(app.getHttpServer()).get('/api/auth/me').auth(adminToken, { type: 'bearer' }).expect(200);
    await request(app.getHttpServer()).get('/api/users').auth(adminToken, { type: 'bearer' }).expect(200);

    const nurse = await login('nurse@vithara.test').expect(200);
    await request(app.getHttpServer()).get('/api/users').auth(nurse.body.accessToken, { type: 'bearer' }).expect(403);
  });

  it('rejects a forged token', async () => {
    await request(app.getHttpServer()).get('/api/auth/me').auth('a.b.c', { type: 'bearer' }).expect(401);
  });

  it('blocks a user with a temporary password until they change it', async () => {
    const res = await login('new@vithara.test').expect(200);
    const token = res.body.accessToken as string;
    await request(app.getHttpServer()).get('/api/auth/me').auth(token, { type: 'bearer' }).expect(200);
    const blocked = await request(app.getHttpServer()).get('/api/users').auth(token, { type: 'bearer' }).expect(403);
    expect(blocked.body.errorCode).toBe('password_change_required');
  });

  it('ends every session after "sign out everywhere"', async () => {
    const tokens = app.get(TokenService);
    const id = accounts[0].id;
    const { accessToken } = await tokens.issue(id, { claims: { sv: versions.get(id) ?? 0 } });
    await request(app.getHttpServer()).get('/api/auth/me').auth(accessToken, { type: 'bearer' }).expect(200);
    await request(app.getHttpServer()).post('/api/auth/sign-out-everywhere').auth(accessToken, { type: 'bearer' }).expect(204);
    await request(app.getHttpServer()).get('/api/auth/me').auth(accessToken, { type: 'bearer' }).expect(401);
  });

  it('rejects a token without a session version', async () => {
    const { accessToken } = await app.get(TokenService).issue(accounts[1].id);
    await request(app.getHttpServer()).get('/api/auth/me').auth(accessToken, { type: 'bearer' }).expect(401);
  });

  it('rejects a weak new password', async () => {
    // Issue a token directly: the login route is rate-limited to 5 attempts per minute.
    const { accessToken } = await app.get(TokenService).issue(accounts[1].id, { claims: { sv: versions.get(accounts[1].id) ?? 0 } });
    await request(app.getHttpServer())
      .post('/api/auth/change-password')
      .auth(accessToken, { type: 'bearer' })
      .send({ currentPassword: PASSWORD, newPassword: 'short' })
      .expect(400);
  });
});
