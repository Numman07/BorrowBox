import { Test, type TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module';

/**
 * Health endpoint end-to-end tests against the real database.
 * Requires PostgreSQL running with the DATABASE_URL from the root
 * .env (local) or from the environment (CI service container).
 */
describe('Health endpoints (with database)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  function httpServer(): Server {
    return app.getHttpServer() as Server;
  }

  it('GET /api/v1/health/live returns 200 with status ok', async () => {
    const res = await request(httpServer()).get('/api/v1/health/live');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', checks: { app: 'ok' } });
  });

  it('GET /api/v1/health/ready returns 200 when PostgreSQL answers', async () => {
    const res = await request(httpServer()).get('/api/v1/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'ok',
      checks: { app: 'ok', database: 'ok' },
    });
  });
});
