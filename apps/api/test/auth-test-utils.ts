import { Test, type TestingModule } from '@nestjs/testing';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import type { IncomingHttpHeaders, Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import request from 'supertest';
import { createPrismaClient } from '../src/database/prisma-client';
import { AppModule } from '../src/app.module';
import { MailService } from '../src/mail/mail.service';
import { InMemoryMailProvider } from '../src/mail/in-memory-mail.provider';
import { RateLimitStore } from '../src/auth/rate-limit.store';
import { resolveTestDatabaseUrl, TEST_DATABASE_NAME } from './db/test-database-url';
import { runScopedPrefix } from './test-db-setup';
import { PrismaService } from '../src/database/prisma.service';
import { HttpExceptionFilter } from '../src/common/http-exception.filter';
import { requestIdMiddleware } from '../src/common/request-id.middleware';
import { validationExceptionFactory } from '../src/common/validation-exception.factory';

/**
 * Shared end-to-end test setup for the auth and users specs.
 *
 * The app boots the real AppModule against the development database
 * (DATABASE_URL from the root .env — the same database the health
 * e2e uses), with MailService replaced by the in-memory provider so
 * tests can read verification/reset tokens without touching the
 * filesystem or a real SMTP server. The global setup mirrors
 * main.ts exactly (helmet, cookie parser, request IDs, exception
 * filter, validation pipe with the shared factory).
 *
 * Test users use the `auth-e2e-` email prefix and are deleted in
 * afterEach, so the seeded demo users are never touched.
 */

export interface AuthTestApp {
  app: INestApplication;
  server: Server;
  mail: InMemoryMailProvider;
  rateLimits: RateLimitStore;
  prisma: PrismaService;
}

export async function createAuthTestApp(): Promise<AuthTestApp> {
  // Correction (review C): API e2e specs run against the
  // disposable test database, never the development database.
  // The URL is resolved and validated (exactly borrowbox_test
  // on localhost) before the app boots, and the app's own
  // database is asserted again after boot.
  process.env.DATABASE_URL = resolveTestDatabaseUrl();
  const mail = new InMemoryMailProvider();
  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(MailService)
    .useValue(mail)
    .compile();

  const app = moduleFixture.createNestApplication();
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
  // Same helmet configuration as main.ts: no CSP (the API serves
  // no HTML), CORP cross-origin so the web app on its own origin
  // can embed API-served listing photos and avatars in <img>
  // tags (see the comment in main.ts).
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(cookieParser());
  app.use(requestIdMiddleware);
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: validationExceptionFactory,
    }),
  );
  await app.init();

  const prisma = app.get(PrismaService);
  await assertDisposableTestDatabase(prisma);

  return {
    app,
    server: app.getHttpServer() as Server,
    mail,
    rateLimits: app.get(RateLimitStore),
    prisma,
  };
}

export const TEST_USER_PREFIX = 'auth-e2e-';
export const USERS_TEST_PREFIX = 'users-e2e-';
export const LISTINGS_TEST_PREFIX = 'listings-e2e-';
export const BOOKINGS_TEST_PREFIX = 'bookings-e2e-';
export const HANDOVER_TEST_PREFIX = 'handover-e2e-';
export const MESSAGES_TEST_PREFIX = 'messages-e2e-';
export const NOTIFICATIONS_TEST_PREFIX = 'notifications-e2e-';
export const REVIEWS_TEST_PREFIX = 'reviews-e2e-';
export const REPORTS_TEST_PREFIX = 'reports-e2e-';
export const ADMIN_TEST_PREFIX = 'admin-e2e-';
export const SAVED_TEST_PREFIX = 'saved-e2e-';

export function testEmail(prefix = TEST_USER_PREFIX): string {
  // Run-owned identifier (follow-up §3): the address embeds
  // this run's id, so cleanup can only ever remove rows this
  // run created. Unrelated accounts — including other
  // `@borrowbox.local` addresses — are never matched.
  return `${runScopedPrefix(prefix)}${randomUUID()}@borrowbox.local`;
}

export function extractToken(url: string): string {
  const token = new URL(url).searchParams.get('token');
  if (token === null) throw new Error(`no token in URL: ${url}`);
  return token;
}

export async function cleanupTestUsers(
  prisma: PrismaService,
  prefix = TEST_USER_PREFIX,
): Promise<void> {
  // Fail closed: never delete users from a database that is not
  // the disposable test database (correction C).
  await assertDisposableTestDatabase(prisma);
  // Run-owned only (follow-up §3): the static prefix alone
  // would also match unrelated accounts and earlier runs'
  // leftovers; the run-scoped prefix matches only users this
  // run created.
  await prisma.user.deleteMany({ where: { email: { startsWith: runScopedPrefix(prefix) } } });
}

/**
 * Confirm the connected database is exactly the disposable test
 * database (correction C). Every API e2e write path goes through
 * here: the app boots against it (createAuthTestApp) and cleanup
 * refuses anything else. A wrong target — the development
 * database, the shadow database, a production database — fails
 * before a single row is written or deleted.
 */
export async function assertDisposableTestDatabase(prisma: PrismaService): Promise<void> {
  const rows = await prisma.$queryRaw<{ current_database: string }[]>`SELECT current_database()`;
  const name = rows[0]?.current_database;
  if (name !== TEST_DATABASE_NAME) {
    throw new Error(
      `refusing to run API e2e tests against database "${name ?? 'unknown'}": ` +
        `expected the disposable test database "${TEST_DATABASE_NAME}"`,
    );
  }
}

/**
 * Deterministic overlap barrier for the follow-up race tests
 * (review §§1–2). A third, independent connection holds the
 * listing row lock in a short transaction; operations started
 * afterwards queue on that lock in start order (PostgreSQL's
 * lock queue does not let a later conflicting waiter overtake
 * an earlier one). waitForLockWaiters observes the queue
 * through pg_stat_activity with a bounded deadline, so the
 * overlap is proven, not slept into existence.
 */
export interface ListingLockHolder {
  /** Commit the holding transaction, releasing the lock. */
  release: () => void;
  /** Resolves once the holding transaction has committed. */
  done: Promise<void>;
}

export async function holdListingLock(listingId: string): Promise<ListingLockHolder> {
  const holder = createPrismaClient(resolveTestDatabaseUrl());
  let release!: () => void;
  let acquired!: () => void;
  const acquiredPromise = new Promise<void>((resolve) => {
    acquired = resolve;
  });
  const releasePromise = new Promise<void>((resolve) => {
    release = resolve;
  });
  const done = holder
    .$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "listings" WHERE "id" = ${listingId}::uuid FOR UPDATE`;
      acquired();
      await releasePromise;
    })
    .finally(async () => {
      await holder.$disconnect();
    });
  await acquiredPromise;
  return { release, done };
}

/**
 * Wait until at least `count` backends on the test database are
 * blocked on a lock. Suites run serially, so a lock waiter can
 * only be an operation the test itself started. Bounded: throws
 * after 10 seconds instead of hanging the suite.
 */
export async function waitForLockWaiters(prisma: PrismaService, count: number): Promise<void> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const rows = await prisma.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    if ((rows[0]?.n ?? 0) >= count) return;
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${count} lock waiter(s) on the test database`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

export interface E2EProfileBody {
  bio: string | null;
  approximateArea: string | null;
  preferredContact: string;
  timezone: string;
  avatarUrl: string | null;
}

/** A user object as returned by the auth endpoints. */
export interface E2EUserBody {
  id: string;
  displayName: string;
  email: string;
  emailVerified: boolean;
  role: string;
  status: string;
  createdAt: string;
  profile?: E2EProfileBody;
  avatarUrl?: string | null;
  /** The API never returns this; the field exists so the specs can
   * assert it is absent. */
  passwordHash?: unknown;
}

/**
 * Loose union of the JSON response shapes the Phase 3 e2e specs
 * assert. Supertest types the body as `any`, so without this the
 * specs trip the no-unsafe-* lint rules on every access. Fields
 * are optional because success, error, private-profile and
 * public-profile responses carry different subsets; the index
 * signature covers fields only asserted by whole-body comparison.
 */
export interface E2EApiBody {
  user?: E2EUserBody;
  profile?: E2EProfileBody;
  id?: string;
  displayName?: string;
  email?: string;
  emailVerified?: boolean;
  role?: string;
  status?: string;
  createdAt?: string;
  bio?: string | null;
  approximateArea?: string | null;
  avatarUrl?: string | null;
  memberSince?: string;
  passwordHash?: unknown;
  requestId?: string;
  statusCode?: number;
  code?: string;
  message?: string;
  details?: Array<{ field: string; message: string }>;
  [key: string]: unknown;
}

/** What the test client returns: status, headers and a typed body. */
export interface TestResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: E2EApiBody;
}

function toTestResponse(res: request.Response): TestResponse {
  return {
    status: res.status,
    headers: res.headers,
    // The cast is compile-time only: for non-JSON responses (the
    // served avatar) the runtime value stays a Buffer, and the
    // avatar test casts it back.
    body: res.body as E2EApiBody,
  };
}

/** A minimal HTTP client that keeps a cookie jar and sends the
 * CSRF token the way the frontend does: the `borrowbox_csrf`
 * cookie value in the `X-CSRF-Token` header. */
export class TestClient {
  private readonly cookies = new Map<string, string>();

  constructor(private readonly server: Server) {}

  cookieHeader(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  csrfToken(): string | undefined {
    return this.cookies.get('borrowbox_csrf');
  }

  hasSession(): boolean {
    return this.cookies.has('borrowbox_session');
  }

  setCookie(name: string, value: string): void {
    this.cookies.set(name, value);
  }

  clearCookies(): void {
    this.cookies.clear();
  }

  private storeCookies(res: request.Response): void {
    const setCookie = res.headers['set-cookie'] as unknown as string[] | undefined;
    if (setCookie === undefined) return;
    for (const header of setCookie) {
      const pair = header.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq === -1) continue;
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      if (value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async get(path: string): Promise<TestResponse> {
    const res = await request(this.server).get(path).set('Cookie', this.cookieHeader());
    this.storeCookies(res);
    return toTestResponse(res);
  }

  async post(
    path: string,
    body: Record<string, unknown>,
    opts: { csrf?: boolean; csrfValue?: string; headers?: Record<string, string> } = {},
  ): Promise<TestResponse> {
    let req = request(this.server).post(path).set('Cookie', this.cookieHeader());
    if (opts.csrf !== false) {
      const token = opts.csrfValue ?? this.csrfToken();
      if (token !== undefined) req = req.set('X-CSRF-Token', token);
    }
    for (const [name, value] of Object.entries(opts.headers ?? {})) req = req.set(name, value);
    const res = await req.send(body);
    this.storeCookies(res);
    return toTestResponse(res);
  }

  async patch(
    path: string,
    body: Record<string, unknown>,
    opts: { csrf?: boolean; csrfValue?: string } = {},
  ): Promise<TestResponse> {
    let req = request(this.server).patch(path).set('Cookie', this.cookieHeader());
    if (opts.csrf !== false) {
      const token = opts.csrfValue ?? this.csrfToken();
      if (token !== undefined) req = req.set('X-CSRF-Token', token);
    }
    const res = await req.send(body);
    this.storeCookies(res);
    return toTestResponse(res);
  }

  async put(
    path: string,
    body: Record<string, unknown>,
    opts: { csrf?: boolean; csrfValue?: string } = {},
  ): Promise<TestResponse> {
    let req = request(this.server).put(path).set('Cookie', this.cookieHeader());
    if (opts.csrf !== false) {
      const token = opts.csrfValue ?? this.csrfToken();
      if (token !== undefined) req = req.set('X-CSRF-Token', token);
    }
    const res = await req.send(body);
    this.storeCookies(res);
    return toTestResponse(res);
  }

  async delete(
    path: string,
    body: Record<string, unknown>,
    opts: { csrf?: boolean; csrfValue?: string } = {},
  ): Promise<TestResponse> {
    let req = request(this.server).delete(path).set('Cookie', this.cookieHeader());
    if (opts.csrf !== false) {
      const token = opts.csrfValue ?? this.csrfToken();
      if (token !== undefined) req = req.set('X-CSRF-Token', token);
    }
    const res = await req.send(body);
    this.storeCookies(res);
    return toTestResponse(res);
  }

  async attachImage(
    listingId: string,
    buffer: Buffer,
    filename: string,
    altText?: string,
    opts: { csrf?: boolean } = {},
  ): Promise<TestResponse> {
    let req = request(this.server)
      .post(`/api/v1/listings/${listingId}/images`)
      .set('Cookie', this.cookieHeader());
    if (opts.csrf !== false) {
      const token = this.csrfToken();
      if (token !== undefined) req = req.set('X-CSRF-Token', token);
    }
    if (altText !== undefined) req = req.field('altText', altText);
    const res = await req.attach('image', buffer, filename);
    this.storeCookies(res);
    return toTestResponse(res);
  }

  async attachAvatar(
    buffer: Buffer,
    filename: string,
    opts: { csrf?: boolean } = {},
  ): Promise<TestResponse> {
    let req = request(this.server)
      .post('/api/v1/users/me/avatar')
      .set('Cookie', this.cookieHeader());
    if (opts.csrf !== false) {
      const token = this.csrfToken();
      if (token !== undefined) req = req.set('X-CSRF-Token', token);
    }
    const res = await req.attach('avatar', buffer, filename);
    this.storeCookies(res);
    return toTestResponse(res);
  }

  async attachEvidence(
    bookingId: string,
    buffer: Buffer,
    filename: string,
    opts: { csrf?: boolean } = {},
  ): Promise<TestResponse> {
    let req = request(this.server)
      .post(`/api/v1/bookings/${bookingId}/evidence`)
      .set('Cookie', this.cookieHeader());
    if (opts.csrf !== false) {
      const token = this.csrfToken();
      if (token !== undefined) req = req.set('X-CSRF-Token', token);
    }
    const res = await req.attach('image', buffer, filename);
    this.storeCookies(res);
    return toTestResponse(res);
  }

  /** Attach an image file to any upload endpoint (Phase 8: report evidence). */
  async attachFile(
    path: string,
    buffer: Buffer,
    filename: string,
    opts: { csrf?: boolean } = {},
  ): Promise<TestResponse> {
    let req = request(this.server).post(path).set('Cookie', this.cookieHeader());
    if (opts.csrf !== false) {
      const token = this.csrfToken();
      if (token !== undefined) req = req.set('X-CSRF-Token', token);
    }
    const res = await req.attach('image', buffer, filename);
    this.storeCookies(res);
    return toTestResponse(res);
  }
}

/** Register a user through the API and return the logged-in client. */
export async function registerClient(
  server: Server,
  email: string,
  password = 'TestPassword123456',
  displayName = 'Test User',
): Promise<TestClient> {
  const client = new TestClient(server);
  await client.get('/api/v1/health/live');
  const res = await client.post('/api/v1/auth/register', {
    displayName,
    email,
    password,
    acceptTerms: true,
  });
  if (res.status !== 201) {
    throw new Error(`register failed (${res.status}): ${JSON.stringify(res.body)}`);
  }
  // Lending, booking and messaging now require a verified email.
  // Test accounts are verified directly in the disposable test
  // database, the same end state as clicking the emailed link;
  // the verification flow itself is covered by the auth specs.
  const prisma = createPrismaClient(resolveTestDatabaseUrl());
  try {
    const verified = await prisma.user.update({
      where: { email },
      data: { emailVerifiedAt: new Date() },
    });
    // Borrowing also requires approved ID verification; test
    // accounts get the same end state as an admin approval.
    // The submit/review flow itself is covered by unit tests.
    await prisma.identityVerification.upsert({
      where: { userId: verified.id },
      update: { status: 'APPROVED', reviewedAt: new Date() },
      create: {
        userId: verified.id,
        status: 'APPROVED',
        frontImageKey: 'identity/00000000-0000-4000-8000-000000000001.jpg',
        reviewedAt: new Date(),
      },
    });
  } finally {
    await prisma.$disconnect();
  }
  return client;
}

/** Log a user in through the API and return the logged-in client. */
export async function loginClient(
  server: Server,
  email: string,
  password = 'TestPassword123456',
): Promise<TestClient> {
  const client = new TestClient(server);
  await client.get('/api/v1/health/live');
  const res = await client.post('/api/v1/auth/login', { email, password });
  if (res.status !== 200) {
    throw new Error(`login failed (${res.status}): ${JSON.stringify(res.body)}`);
  }
  return client;
}

/** Give a test admin a confirmed MFA credential and mark their
 * existing sessions MFA-verified, so privileged-route tests
 * exercise the real guard instead of bypassing it. */
export async function grantAdminMfa(prisma: PrismaService, userId: string): Promise<void> {
  const credential = await prisma.mfaCredential.upsert({
    where: { userId },
    update: { confirmedAt: new Date() },
    create: { userId, secretCiphertext: 'test-only', confirmedAt: new Date() },
  });
  void credential;
  await prisma.session.updateMany({ where: { userId }, data: { mfaVerifiedAt: new Date() } });
}
