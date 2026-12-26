import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { Role } from '@prisma/client';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import { createTestPrisma, resetTestDatabase } from '../db.helper';

describe('Authentication & RBAC — Integration Tests', () => {
  const prisma = createTestPrisma();
  const app = createApp(prisma);

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('POST /api/auth/signup registers a FAN user, normalizes email, and never exposes passwordHash', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: '  Virat Fan  ',
      email: '  FAN@Example.COM  ',
      password: 'securepassword123',
    });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toEqual({
      id: expect.any(String),
      name: 'Virat Fan',
      email: 'fan@example.com',
      role: 'fan',
    });
    expect(res.body.user).not.toHaveProperty('passwordHash');
    expect(res.body.user).not.toHaveProperty('password');

    const dbUser = await prisma.user.findUnique({ where: { email: 'fan@example.com' } });
    expect(dbUser).not.toBeNull();
    expect(dbUser?.role).toBe(Role.FAN);
    expect(dbUser?.passwordHash).not.toBe('securepassword123');
    expect(await bcrypt.compare('securepassword123', dbUser!.passwordHash)).toBe(true);
  });

  it('ignores client-supplied role during public signup and always assigns FAN', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Escalation Attempt',
      email: 'attacker@example.com',
      password: 'securepassword123',
      role: 'ADMIN',
    });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('fan');

    const dbUser = await prisma.user.findUnique({ where: { email: 'attacker@example.com' } });
    expect(dbUser?.role).toBe(Role.FAN);
  });

  it('prevents duplicate signup with normalized case-insensitive email', async () => {
    await request(app).post('/api/auth/signup').send({
      name: 'First User',
      email: 'dup@example.com',
      password: 'securepassword123',
    });

    const dupRes = await request(app).post('/api/auth/signup').send({
      name: 'Second User',
      email: 'DUP@EXAMPLE.COM',
      password: 'anotherpassword123',
    });

    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('CONFLICT');
  });

  it('validates signup inputs and rejects weak payloads', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: 'A',
      email: 'not-an-email',
      password: 'short',
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('POST /api/auth/login authenticates valid credentials and returns safe errors on failure', async () => {
    await request(app).post('/api/auth/signup').send({
      name: 'Login User',
      email: 'login@example.com',
      password: 'securepassword123',
    });

    const okRes = await request(app).post('/api/auth/login').send({
      email: '  LOGIN@Example.COM ',
      password: 'securepassword123',
    });

    expect(okRes.status).toBe(200);
    expect(typeof okRes.body.token).toBe('string');
    expect(okRes.body.user.email).toBe('login@example.com');
    expect(okRes.body.user.role).toBe('fan');
    expect(okRes.body.user).not.toHaveProperty('passwordHash');

    const badPassRes = await request(app).post('/api/auth/login').send({
      email: 'login@example.com',
      password: 'wrongpassword',
    });
    const badEmailRes = await request(app).post('/api/auth/login').send({
      email: 'nonexistent@example.com',
      password: 'securepassword123',
    });

    expect(badPassRes.status).toBe(401);
    expect(badEmailRes.status).toBe(401);
    expect(badPassRes.body.error.message).toBe(badEmailRes.body.error.message);
  });

  it('enforces JWT verification on protected endpoints', async () => {
    const signupRes = await request(app).post('/api/auth/signup').send({
      name: 'Token User',
      email: 'token@example.com',
      password: 'securepassword123',
    });
    const token = signupRes.body.token as string;

    const noTokenRes = await request(app).get('/api/auth/me');
    expect(noTokenRes.status).toBe(401);

    const invalidTokenRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer not-a-real-jwt');
    expect(invalidTokenRes.status).toBe(401);

    const expiredToken = jwt.sign(
      { sub: signupRes.body.user.id, email: 'token@example.com', role: Role.FAN },
      env.JWT_SECRET,
      { expiresIn: -10 },
    );
    const expiredRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);

    const validRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(validRes.status).toBe(200);
    expect(validRes.body.user.email).toBe('token@example.com');
  });

  it('enforces ADMIN role on POST /api/matches', async () => {
    const fanRes = await request(app).post('/api/auth/signup').send({
      name: 'Regular Fan',
      email: 'regularfan@example.com',
      password: 'securepassword123',
    });
    const fanToken = fanRes.body.token as string;

    const payload = {
      id: 'ind-aus-odi',
      name: 'India vs Australia ODI',
      homeTeam: 'India',
      awayTeam: 'Australia',
    };

    const unauthRes = await request(app).post('/api/matches').send(payload);
    expect(unauthRes.status).toBe(401);

    const forbiddenRes = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${fanToken}`)
      .send(payload);
    expect(forbiddenRes.status).toBe(403);

    // Bootstrap an ADMIN user directly (simulating env seed)
    const adminHash = await bcrypt.hash('adminpassword123', 4);
    await prisma.user.create({
      data: {
        name: 'Admin User',
        email: 'admin@example.com',
        passwordHash: adminHash,
        role: Role.ADMIN,
      },
    });

    const adminLoginRes = await request(app).post('/api/auth/login').send({
      email: 'admin@example.com',
      password: 'adminpassword123',
    });
    expect(adminLoginRes.status).toBe(200);
    expect(adminLoginRes.body.user.role).toBe('admin');

    const createdRes = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${adminLoginRes.body.token}`)
      .send(payload);

    expect(createdRes.status).toBe(201);
    expect(createdRes.body.match.id).toBe('ind-aus-odi');
    expect(createdRes.body.match.lastSeq).toBe(0);
  });
});
