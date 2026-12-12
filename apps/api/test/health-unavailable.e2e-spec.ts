import { Test, type TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { createServer, type Server as NetServer, type Socket } from 'node:net';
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
 * Deterministic and local: the test opens a TCP server on localhost
 * that accepts connections but never answers them (a "black hole"),
 * and points DATABASE_URL at it. No external IP is involved, so the
 * test behaves the same on any network.
 */
describe('Health readiness (database query times out)', () => {
  let app: INestApplication;
  let blackHole: NetServer;
  let blackHolePort: number;
  let blackHoleSockets: Socket[];

  beforeAll(async () => {
    blackHoleSockets = [];
    blackHole = createServer((socket) => {
      // Accept the connection and never reply to anything.
      blackHoleSockets.push(socket);
      socket.on('error', () => {
        /* ignore — the socket is intentionally left hanging */
      });
    });
    await new Promise<void>((resolve) => {
      blackHole.listen(0, '127.0.0.1', () => {
        const address = blackHole.address();
        blackHolePort = typeof address === 'object' && address !== null ? address.port : 0;
        resolve();
      });
    });

    const stubConfig = {
      get: (key: string): string | undefined =>
        key === 'DATABASE_URL'
          ? `postgresql://borrowbox:borrowbox@127.0.0.1:${blackHolePort}/borrowbox`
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
    // Always tear the black-hole server down, even if app.close()
    // throws: a listening server keeps the Jest worker alive forever.
    try {
      if (app) {
        await app.close();
      }
    } finally {
      for (const socket of blackHoleSockets) {
        socket.destroy();
      }
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Test server failed to close')), 2000);
        blackHole.close((error) => {
          clearTimeout(timeout);
          if (error) reject(error);
          else resolve();
        });
      });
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
