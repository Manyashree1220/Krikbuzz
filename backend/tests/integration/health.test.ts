import request from 'supertest';
import { createApp } from '../../src/app';
import { createTestPrisma } from '../db.helper';

describe('Health API — Integration Tests', () => {
  const prisma = createTestPrisma();
  const app = createApp(prisma);

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('GET /api/health returns exact required JSON { status: "ok" }', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(Object.keys(res.body)).toEqual(['status']);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('returns structured 404 JSON for unknown routes', async () => {
    const res = await request(app).get('/api/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body).toHaveProperty('error.code', 'NOT_FOUND');
    expect(res.body).toHaveProperty('error.message');
  });
});
