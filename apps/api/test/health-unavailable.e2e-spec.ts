import { Test, type TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { join } from 'node:path';
import type { Server } from 'node:http';
import request from 'supertest';
import { HealthModule } from '../src/health/health.module';
import { validateEnv } from '../src/config/env.validation';

/**
 * Readiness must fail closed: when PostgreSQL is unreachable the
 * endpoint returns 503, never a false "ok".
 *
 * This test boots the real HealthModule with the real ConfigModule
 * (validating the real .env), then overrides ConfigService with a stub
 * pointing at a port nothing listens on (127.0.0.1:5999), so it does
 * not touch the real database or any other service.
 */
describe('Health readiness (database unavailable)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const stubConfig = {
      get: (key: string): string | undefined =>
        key === 'DATABASE_URL'
          ? 'postgresql://borrowbox:borrowbox@127.0.0.1:5999/borrowbox'
          : undefined,
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: validateEnv,
          cache: true,
          envFilePath: join(__dirname, '..', '..', '..', '.env'),
        }),
        HealthModule,
      ],
    })
      .overrideProvider(ConfigService)
      .useValue(stubConfig)
      .compile();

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

  it('GET /api/v1/health/ready returns 503 with database error', async () => {
    const res = await request(httpServer()).get('/api/v1/health/ready');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: 'error',
      checks: { app: 'ok', database: 'error' },
    });
  });

  it('GET /api/v1/health/live still returns 200', async () => {
    const res = await request(httpServer()).get('/api/v1/health/live');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', checks: { app: 'ok' } });
  });
});

/**
 * Readiness must also fail closed when the database hangs instead of
 * refusing the connection: the probe is bounded by the query timeout
 * and the method-level ceiling, so it returns 503 within seconds
 * instead of hanging the request.
 *
 * 10.255.255.1 is a non-routable address, so TCP connects stall until
 * the timeouts fire. Nothing on the real database is touched.
 */
describe('Health readiness (database query times out)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const stubConfig = {
      get: (key: string): string | undefined =>
        key === 'DATABASE_URL'
          ? 'postgresql://borrowbox:borrowbox@10.255.255.1:5432/borrowbox'
          : undefined,
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: validateEnv,
          cache: true,
          envFilePath: join(__dirname, '..', '..', '..', '.env'),
        }),
        HealthModule,
      ],
    })
      .overrideProvider(ConfigService)
      .useValue(stubConfig)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('GET /api/v1/health/ready returns 503 within the bounded probe time', async () => {
    const startedAt = Date.now();
    const res = await request(app.getHttpServer() as Server).get('/api/v1/health/ready');
    const elapsedMs = Date.now() - startedAt;
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: 'error',
      checks: { app: 'ok', database: 'error' },
    });
    expect(elapsedMs).toBeLessThan(10000);
  });
});
