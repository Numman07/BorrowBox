import { randomUUID } from 'node:crypto';
import { readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../src/generated/prisma/client';
import sharp from 'sharp';
import type { Env } from '../src/config/env.validation';
import {
  LISTINGS_TEST_PREFIX,
  TestClient,
  cleanupTestUsers,
  createAuthTestApp,
  holdListingLock,
  registerClient,
  testEmail,
  waitForLockWaiters,
  type AuthTestApp,
  type TestResponse,
} from './auth-test-utils';
import { runScopedPrefix } from './test-db-setup';
import { ListingsService } from '../src/listings/listings.service';

/**
 * Listings & discovery e2e (blueprint §5.2, §5.3, §11.3, §12.4).
 *
 * Runs against the development database (seeded demo data):
 * search tests assert on the fixed seed listings (12 PUBLISHED),
 * while write tests use their own users (listings-e2e- prefix)
 * and unique titles, and clean up after themselves. Seed rows
 * are never modified.
 */

const RUN = randomUUID().slice(0, 8);

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

interface E2EListingImage {
  id: string;
  url: string;
  altText: string | null;
  sortOrder: number;
}

interface E2EListingBody {
  id: string;
  slug: string;
  title: string;
  description: string;
  status: string;
  condition: string;
  lendingMode: string;
  optionalFee: string | null;
  replacementValue?: string | null;
  bookingTermsLocked?: boolean;
  pickupArea: string;
  owner: { id: string; displayName: string; approximateArea: string | null };
  category: { id: string; name: string; slug: string };
  images: E2EListingImage[];
  [key: string]: unknown;
}

interface E2EListResponse {
  items: E2EListingBody[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

interface E2EAvailabilityBlock {
  startAt: string;
  endAt: string;
  reason?: string;
}

interface E2EAvailabilityResponse {
  blocks: E2EAvailabilityBlock[];
  bookedRanges: Array<{ startAt: string; endAt: string }>;
}

function asListing(res: TestResponse): E2EListingBody {
  return res.body as unknown as E2EListingBody;
}

function asList(res: TestResponse): E2EListResponse {
  return res.body as unknown as E2EListResponse;
}

function asAvailability(res: TestResponse): E2EAvailabilityResponse {
  return res.body as unknown as E2EAvailabilityResponse;
}

function validCreateBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: `Phase4 Test Item ${RUN}`,
    description: 'A test listing created by the Phase 4 e2e spec.',
    categoryId: '',
    condition: 'GOOD',
    lendingMode: 'FREE',
    pickupArea: 'Dhanmondi, Dhaka',
    ...overrides,
  };
}

describe('listings e2e', () => {
  let ctx: AuthTestApp;
  let owner: TestClient;
  let other: TestClient;
  let borrower: TestClient;
  let ownerId: string;
  let borrowerId: string;
  let categoryIdBySlug: Map<string, string>;
  let uploadsDir: string;

  /** Remove every listing (and its bookings/files) owned by the
   * test users, then the users themselves. */
  async function cleanupListings(): Promise<void> {
    const listings = await ctx.prisma.listing.findMany({
      where: { owner: { email: { startsWith: runScopedPrefix(LISTINGS_TEST_PREFIX) } } },
      select: { id: true },
    });
    const ids = listings.map((listing) => listing.id);
    const images = await ctx.prisma.listingImage.findMany({
      where: { listingId: { in: ids } },
      select: { storageKey: true },
    });
    await ctx.prisma.booking.deleteMany({ where: { listingId: { in: ids } } });
    await ctx.prisma.listing.deleteMany({ where: { id: { in: ids } } });
    await cleanupTestUsers(ctx.prisma, LISTINGS_TEST_PREFIX);
    for (const image of images) {
      if (image.storageKey.startsWith('listings/')) {
        await rm(join(uploadsDir, image.storageKey), { force: true }).catch(() => undefined);
      }
    }
  }

  async function createListing(
    client: TestClient,
    overrides: Record<string, unknown> = {},
  ): Promise<E2EListingBody> {
    const body = validCreateBody(overrides);
    if (body['categoryId'] === '') body['categoryId'] = categoryIdBySlug.get('books');
    const res = await client.post('/api/v1/listings', body);
    expect(res.status).toBe(201);
    return asListing(res);
  }

  async function publishListing(client: TestClient, id: string): Promise<E2EListingBody> {
    const res = await client.post(`/api/v1/listings/${id}/publish`, {});
    expect(res.status).toBe(200);
    return asListing(res);
  }

  /** Insert a booking directly (Phase 5 API does not exist yet). */
  async function insertBooking(
    listingId: string,
    ownerUserId: string,
    borrowerUserId: string,
    status: 'PENDING' | 'APPROVED' | 'COMPLETED',
    startAt: string,
    endAt: string,
  ): Promise<string> {
    const booking = await ctx.prisma.booking.create({
      data: {
        listingId,
        ownerId: ownerUserId,
        borrowerId: borrowerUserId,
        status,
        startAt: new Date(startAt),
        endAt: new Date(endAt),
      },
    });
    return booking.id;
  }

  async function countUploadFiles(): Promise<number> {
    const dir = join(uploadsDir, 'listings');
    const entries = await readdir(dir).catch(() => [] as string[]);
    return entries.length;
  }

  beforeAll(async () => {
    ctx = await createAuthTestApp();
    const config = ctx.app.get<ConfigService<Env, true>>(ConfigService);
    uploadsDir = resolve(process.cwd(), config.get('UPLOAD_DIR', { infer: true }));
    await cleanupListings();
    owner = await registerClient(
      ctx.server,
      testEmail(LISTINGS_TEST_PREFIX),
      'TestPassword123456',
      'Listing Owner',
    );
    other = await registerClient(
      ctx.server,
      testEmail(LISTINGS_TEST_PREFIX),
      'TestPassword123456',
      'Other User',
    );
    borrower = await registerClient(
      ctx.server,
      testEmail(LISTINGS_TEST_PREFIX),
      'TestPassword123456',
      'Borrower User',
    );
    const meOwner = await owner.get('/api/v1/users/me');
    ownerId = (meOwner.body as unknown as E2EListingBody).id;
    const meBorrower = await borrower.get('/api/v1/users/me');
    borrowerId = (meBorrower.body as unknown as E2EListingBody).id;
    const categories = await owner.get('/api/v1/categories');
    expect(categories.status).toBe(200);
    const list = categories.body['categories'] as Array<{
      id: string;
      slug: string;
    }>;
    categoryIdBySlug = new Map(list.map((category) => [category.slug, category.id]));
  });

  afterAll(async () => {
    await cleanupListings();
    await ctx.app.close();
  });

  beforeEach(() => {
    ctx.rateLimits.clear();
    ctx.mail.clear();
  });

  describe('categories', () => {
    it('lists the 8 seeded active categories to guests', async () => {
      const guest = new TestClient(ctx.server);
      const res = await guest.get('/api/v1/categories');
      expect(res.status).toBe(200);
      const categories = res.body['categories'] as Array<{ slug: string }>;
      expect(categories).toHaveLength(8);
      expect(categories.map((c) => c.slug)).toContain('books');
      expect(categories.map((c) => c.slug)).toContain('photography');
    });
  });

  describe('search', () => {
    it('returns only PUBLISHED listings by default', async () => {
      const guest = new TestClient(ctx.server);
      const res = await guest.get('/api/v1/listings');
      expect(res.status).toBe(200);
      const page = asList(res);
      expect(page.total).toBeGreaterThanOrEqual(12);
      expect(page.limit).toBe(20);
      expect(page.page).toBe(1);
      for (const item of page.items) {
        expect(item.status).toBe('PUBLISHED');
        expect(item.replacementValue).toBeUndefined();
        expect(item.owner).not.toHaveProperty('email');
      }
    });

    it('full-text search finds camera listings and not the textbook', async () => {
      const guest = new TestClient(ctx.server);
      const res = await guest.get('/api/v1/listings?q=camera');
      expect(res.status).toBe(200);
      const page = asList(res);
      const slugs = page.items.map((item) => item.slug);
      expect(slugs).toContain('canon-eos-2000d-dslr');
      expect(slugs).toContain('camera-tripod-stand');
      expect(slugs).not.toContain('introductory-physics-textbook');
      // Follow-up §3: the total is checked against the database
      // itself (the same FTS predicate and visibility filters),
      // not a hard-coded global count — unrelated rows from
      // other runs are preserved, so only the seeded subset is
      // asserted by its stable slugs above.
      const rows = await ctx.prisma.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM "listings" l
        WHERE l."status" = 'PUBLISHED' AND l."deleted_at" IS NULL
          AND to_tsvector('english', l."title" || ' ' || l."description")
              @@ to_tsquery('english', 'camera')`;
      expect(page.total).toBe(rows[0]?.n);
      expect(page.total).toBeGreaterThanOrEqual(2);
    });

    it('a query with no searchable terms returns an empty page, not an error', async () => {
      const guest = new TestClient(ctx.server);
      const res = await guest.get('/api/v1/listings?q=!!!');
      expect(res.status).toBe(200);
      expect(asList(res).total).toBe(0);
      expect(asList(res).items).toEqual([]);
    });

    it('filters by category, condition, lending mode and area', async () => {
      const guest = new TestClient(ctx.server);
      const byCategory = await guest.get('/api/v1/listings?category=photography');
      expect(byCategory.status).toBe(200);
      expect(asList(byCategory).total).toBeGreaterThanOrEqual(2);
      for (const item of asList(byCategory).items) {
        expect(item.category.slug).toBe('photography');
      }
      const byCondition = await guest.get('/api/v1/listings?condition=LIKE_NEW');
      for (const item of asList(byCondition).items) {
        expect(item.condition).toBe('LIKE_NEW');
      }
      const byMode = await guest.get('/api/v1/listings?lendingMode=FEE');
      for (const item of asList(byMode).items) {
        expect(item.lendingMode).toBe('FEE');
      }
      const byArea = await guest.get('/api/v1/listings?area=Dhanmondi');
      expect(asList(byArea).total).toBeGreaterThan(0);
      const noArea = await guest.get('/api/v1/listings?area=Nowhereville');
      expect(asList(noArea).total).toBe(0);
    });

    it('bounds pagination: limit 51 and page 0 are 400', async () => {
      const guest = new TestClient(ctx.server);
      const tooBig = await guest.get('/api/v1/listings?limit=51');
      expect(tooBig.status).toBe(400);
      expect(tooBig.body.code).toBe('VALIDATION_ERROR');
      const pageZero = await guest.get('/api/v1/listings?page=0');
      expect(pageZero.status).toBe(400);
      const one = await guest.get('/api/v1/listings?limit=1&page=2');
      expect(one.status).toBe(200);
      expect(asList(one).items).toHaveLength(1);
      expect(asList(one).page).toBe(2);
    });

    it('date filter needs both ends and from before to', async () => {
      const guest = new TestClient(ctx.server);
      const onlyFrom = await guest.get('/api/v1/listings?availableFrom=2031-06-01');
      expect(onlyFrom.status).toBe(400);
      const reversed = await guest.get(
        '/api/v1/listings?availableFrom=2031-06-10&availableTo=2031-06-01',
      );
      expect(reversed.status).toBe(400);
    });

    it('date filter excludes a listing with a confirmed booking in range, keeps adjacent ranges', async () => {
      const listing = await createListing(owner, { title: `Date Filter Item ${RUN}` });
      await publishListing(owner, listing.id);
      await insertBooking(
        listing.id,
        ownerId,
        borrowerId,
        'APPROVED',
        '2031-06-10T00:00:00.000Z',
        '2031-06-12T00:00:00.000Z',
      );
      const guest = new TestClient(ctx.server);
      const overlapping = await guest.get(
        `/api/v1/listings?q=${encodeURIComponent(`Date Filter Item ${RUN}`)}&availableFrom=2031-06-11T00:00:00.000Z&availableTo=2031-06-13T00:00:00.000Z`,
      );
      expect(asList(overlapping).total).toBe(0);
      const adjacent = await guest.get(
        `/api/v1/listings?q=${encodeURIComponent(`Date Filter Item ${RUN}`)}&availableFrom=2031-06-12T00:00:00.000Z&availableTo=2031-06-14T00:00:00.000Z`,
      );
      expect(asList(adjacent).total).toBe(1);
    });

    it('relevance sort puts the stronger match first', async () => {
      // Isolated fixture (follow-up §3): a term only this run's
      // two listings contain, so the ordering assertion does not
      // depend on the global listing set. The short listing
      // mentions the term twice; the long one once.
      const strong = await createListing(owner, {
        title: `Zqxrel ${RUN} stand`,
        description: 'Zqxrel stand, sturdy and light.',
      });
      await publishListing(owner, strong.id);
      const weak = await createListing(owner, {
        title: `Ordinary stand ${RUN}`,
        description:
          'A perfectly ordinary aluminium stand for general household use, ' +
          'mentioned alongside a zqxrel only in passing at the very end.',
      });
      await publishListing(owner, weak.id);
      const guest = new TestClient(ctx.server);
      const res = await guest.get('/api/v1/listings?q=zqxrel&sort=relevance');
      expect(res.status).toBe(200);
      expect(asList(res).total).toBe(2);
      expect(asList(res).items[0].slug).toBe(strong.slug);
      expect(asList(res).items[1].slug).toBe(weak.slug);
    });

    it('uses the full-text index for a search (EXPLAIN shows the GIN index)', async () => {
      // Correction (review E): the predicate and the index must
      // use the same expression. With only the 12 seeded listings
      // the planner prefers a sequential scan, so insert enough
      // representative rows for it to choose the index, run the
      // exact query the service runs, and assert the index
      // appears in the plan. No plan is forced: if the planner
      // did not choose the index, this test would fail.
      const categoryId = categoryIdBySlug.get('photography');
      expect(categoryId).toBeDefined();
      // 5000 rows with only 1% matching the term: selective
      // enough for the planner to prefer the index over a scan.
      // The term is unique to this fixture (follow-up §3), so
      // the exact API total below is isolated from seeded and
      // unrelated rows, and a crashed run cannot pollute the
      // seeded 'camera' search.
      const rows = Array.from({ length: 5000 }, (_, i) => ({
        title: i % 100 === 0 ? `Synthetic zqxcam item ${i}` : `Synthetic household item ${i}`,
        description:
          i % 100 === 0 ? 'A zqxcam for the index test.' : 'A household item for the index test.',
        slug: `synthetic-index-item-${RUN}-${i}`,
        categoryId: categoryId!,
        ownerId,
        condition: 'GOOD' as const,
        lendingMode: 'FREE' as const,
        pickupArea: 'Dhanmondi, Dhaka',
        status: 'PUBLISHED' as const,
        publishedAt: new Date(),
      }));
      await ctx.prisma.listing.createMany({ data: rows });
      // Fresh statistics, or the planner works from the old
      // 12-row estimates and never considers the index.
      await ctx.prisma.$executeRaw`ANALYZE "listings"`;
      const plan = await ctx.prisma.$queryRaw<{ 'QUERY PLAN': string }[]>(
        Prisma.sql`EXPLAIN SELECT l."id" FROM "listings" l WHERE l."status" = 'PUBLISHED' AND l."deleted_at" IS NULL AND to_tsvector('english', l."title" || ' ' || l."description") @@ to_tsquery('english', 'zqxcam')`,
      );
      const text = plan.map((row) => row['QUERY PLAN']).join('\n');
      expect(text).toContain('listings_title_description_fts_idx');
      // And the API itself returns exactly the 50 synthetic
      // matches for the fixture term.
      const guest = new TestClient(ctx.server);
      const res = await guest.get('/api/v1/listings?q=zqxcam');
      expect(res.status).toBe(200);
      expect(asList(res).total).toBe(50);
    });
    it('search is rate-limited: the 121st search in a minute is 429, then allowed again after a reset', async () => {
      // Correction (review C, blueprint §12.5): 120 searches per
      // minute per IP.
      const guest = new TestClient(ctx.server);
      for (let i = 0; i < 120; i += 1) {
        const res = await guest.get('/api/v1/listings?q=camera');
        expect(res.status).toBe(200);
      }
      const limited = await guest.get('/api/v1/listings?q=camera');
      expect(limited.status).toBe(429);
      expect((limited.body as { code?: string }).code).toBe('RATE_LIMITED');
      expect(limited.headers['retry-after']).toBeDefined();
      ctx.rateLimits.clear();
      const again = await guest.get('/api/v1/listings?q=camera');
      expect(again.status).toBe(200);
    });
  });

  describe('create', () => {
    it('guests cannot create (401)', async () => {
      const guest = new TestClient(ctx.server);
      const res = await guest.post('/api/v1/listings', validCreateBody());
      expect(res.status).toBe(401);
    });

    it('creates a DRAFT with a slug from the title', async () => {
      const listing = await createListing(owner, { title: `My Test Drill ${RUN}` });
      expect(listing.status).toBe('DRAFT');
      expect(listing.slug).toBe(`my-test-drill-${RUN.toLowerCase()}`);
      expect(listing.owner.displayName).toBe('Listing Owner');
    });

    it('a duplicate title gets a numbered slug, not an error', async () => {
      const first = await createListing(owner, { title: `Duplicate Title ${RUN}` });
      const second = await createListing(owner, { title: `Duplicate Title ${RUN}` });
      expect(second.slug).toBe(`${first.slug}-2`);
    });

    it('rejects bad input with field details', async () => {
      const shortTitle = await owner.post(
        '/api/v1/listings',
        validCreateBody({ title: 'x', categoryId: categoryIdBySlug.get('books') }),
      );
      expect(shortTitle.status).toBe(400);
      expect(shortTitle.body.code).toBe('VALIDATION_ERROR');
      expect(shortTitle.body.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'title' })]),
      );
      const badCategory = await owner.post(
        '/api/v1/listings',
        validCreateBody({ categoryId: randomUUID() }),
      );
      expect(badCategory.status).toBe(400);
      expect(badCategory.body.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'categoryId' })]),
      );
      const sneaky = await owner.post(
        '/api/v1/listings',
        validCreateBody({ status: 'PUBLISHED', ownerId: ownerId }),
      );
      expect(sneaky.status).toBe(400);
    });

    it('enforces the fee rule: FEE needs a fee, FREE must not have one', async () => {
      const feeWithoutAmount = await owner.post(
        '/api/v1/listings',
        validCreateBody({ lendingMode: 'FEE', categoryId: categoryIdBySlug.get('books') }),
      );
      expect(feeWithoutAmount.status).toBe(400);
      expect(feeWithoutAmount.body.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'optionalFee' })]),
      );
      const freeWithFee = await owner.post(
        '/api/v1/listings',
        validCreateBody({
          lendingMode: 'FREE',
          optionalFee: 100,
          categoryId: categoryIdBySlug.get('books'),
        }),
      );
      expect(freeWithFee.status).toBe(400);
      const paid = await createListing(owner, {
        title: `Paid Item ${RUN}`,
        lendingMode: 'FEE',
        optionalFee: 250,
      });
      expect(paid.lendingMode).toBe('FEE');
      expect(paid.optionalFee).toBe('250');
    });
  });

  describe('detail', () => {
    it('a published seed listing is public and hides private fields', async () => {
      const guest = new TestClient(ctx.server);
      const res = await guest.get('/api/v1/listings/canon-eos-2000d-dslr');
      expect(res.status).toBe(200);
      const listing = asListing(res);
      expect(listing.title).toBe('Canon EOS 2000D DSLR Camera');
      expect(listing.replacementValue).toBeUndefined();
      expect(listing.owner).not.toHaveProperty('email');
      expect(listing.images).toHaveLength(1);
      expect(listing.images[0].url).toContain('/api/v1/listings/canon-eos-2000d-dslr/images/');
    });

    it('a draft is 404 for guests and strangers, visible to its owner with private fields', async () => {
      const listing = await createListing(owner, {
        title: `Hidden Draft ${RUN}`,
        replacementValue: 5000,
      });
      const guest = new TestClient(ctx.server);
      expect((await guest.get(`/api/v1/listings/${listing.slug}`)).status).toBe(404);
      expect((await other.get(`/api/v1/listings/${listing.slug}`)).status).toBe(404);
      const asOwner = await owner.get(`/api/v1/listings/${listing.slug}`);
      expect(asOwner.status).toBe(200);
      expect(asListing(asOwner).replacementValue).toBe('5000');
      expect(asListing(asOwner).bookingTermsLocked).toBe(false);
    });

    it('unknown slugs are 404', async () => {
      const guest = new TestClient(ctx.server);
      expect((await guest.get('/api/v1/listings/no-such-listing')).status).toBe(404);
    });
  });

  describe('status transitions', () => {
    it('publish, pause, archive follow the state machine; invalid moves are 409', async () => {
      const listing = await createListing(owner, { title: `State Machine ${RUN}` });
      const published = await publishListing(owner, listing.id);
      expect(published.status).toBe('PUBLISHED');
      expect(published.publishedAt).not.toBeNull();
      const publishAgain = await owner.post(`/api/v1/listings/${listing.id}/publish`, {});
      expect(publishAgain.status).toBe(409);
      expect(publishAgain.body.code).toBe('LISTING_STATUS_INVALID');
      const paused = await owner.post(`/api/v1/listings/${listing.id}/pause`, {});
      expect(paused.status).toBe(200);
      expect(asListing(paused).status).toBe('PAUSED');
      const pauseAgain = await owner.post(`/api/v1/listings/${listing.id}/pause`, {});
      expect(pauseAgain.status).toBe(409);
      const archived = await owner.post(`/api/v1/listings/${listing.id}/archive`, {});
      expect(archived.status).toBe(200);
      expect(asListing(archived).status).toBe('ARCHIVED');
      const publishArchived = await owner.post(`/api/v1/listings/${listing.id}/publish`, {});
      expect(publishArchived.status).toBe(409);
    });

    it('a paused listing disappears from search and direct guest access', async () => {
      const listing = await createListing(owner, { title: `Pause Hides ${RUN}` });
      await publishListing(owner, listing.id);
      const guest = new TestClient(ctx.server);
      expect(
        asList(await guest.get(`/api/v1/listings?q=${encodeURIComponent(`Pause Hides ${RUN}`)}`))
          .total,
      ).toBe(1);
      await owner.post(`/api/v1/listings/${listing.id}/pause`, {});
      expect(
        asList(await guest.get(`/api/v1/listings?q=${encodeURIComponent(`Pause Hides ${RUN}`)}`))
          .total,
      ).toBe(0);
      expect((await guest.get(`/api/v1/listings/${listing.slug}`)).status).toBe(404);
      expect((await owner.get(`/api/v1/listings/${listing.slug}`)).status).toBe(200);
    });

    it('a stranger gets 403 on a published listing, 404 on a draft', async () => {
      const draft = await createListing(owner, { title: `Stranger Draft ${RUN}` });
      expect((await other.post(`/api/v1/listings/${draft.id}/publish`, {})).status).toBe(404);
      await publishListing(owner, draft.id);
      const res = await other.post(`/api/v1/listings/${draft.id}/pause`, {});
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });
  });

  describe('update and booking-terms lock', () => {
    it('the owner can edit the title; the slug never changes', async () => {
      const listing = await createListing(owner, { title: `Rename Me ${RUN}` });
      const res = await owner.patch(`/api/v1/listings/${listing.id}`, { title: 'Renamed Title' });
      expect(res.status).toBe(200);
      expect(asListing(res).title).toBe('Renamed Title');
      expect(asListing(res).slug).toBe(listing.slug);
    });

    it('a stranger cannot edit a published listing (403)', async () => {
      const listing = await createListing(owner, { title: `Stranger Edit ${RUN}` });
      await publishListing(owner, listing.id);
      const res = await other.patch(`/api/v1/listings/${listing.id}`, { title: 'Hijacked' });
      expect(res.status).toBe(403);
    });

    it('an approved booking locks pickup area, rules and fee — but not the title', async () => {
      const listing = await createListing(owner, {
        title: `Locked Terms ${RUN}`,
        lendingMode: 'FEE',
        optionalFee: 100,
        rules: 'Return by 6pm.',
      });
      await publishListing(owner, listing.id);
      await insertBooking(
        listing.id,
        ownerId,
        borrowerId,
        'APPROVED',
        '2031-08-10T00:00:00.000Z',
        '2031-08-12T00:00:00.000Z',
      );
      const locked = await owner.patch(`/api/v1/listings/${listing.id}`, {
        pickupArea: 'Somewhere else',
      });
      expect(locked.status).toBe(409);
      expect(locked.body.code).toBe('BOOKING_TERMS_LOCKED');
      const feeLocked = await owner.patch(`/api/v1/listings/${listing.id}`, {
        optionalFee: 999,
      });
      expect(feeLocked.status).toBe(409);
      const titleOk = await owner.patch(`/api/v1/listings/${listing.id}`, {
        title: `Locked Terms Renamed ${RUN}`,
      });
      expect(titleOk.status).toBe(200);
      const detail = await owner.get(`/api/v1/listings/${listing.slug}`);
      expect(asListing(detail).bookingTermsLocked).toBe(true);
      expect(asListing(detail).pickupArea).toBe('Dhanmondi, Dhaka');
    });

    it('resubmitting unchanged locked values with a new title succeeds when terms are locked', async () => {
      const listing = await createListing(owner, {
        title: `Locked Unchanged ${RUN}`,
        lendingMode: 'FEE',
        optionalFee: 100,
        rules: 'Return by 6pm.',
      });
      await publishListing(owner, listing.id);
      await insertBooking(
        listing.id,
        ownerId,
        borrowerId,
        'APPROVED',
        '2031-08-10T00:00:00.000Z',
        '2031-08-12T00:00:00.000Z',
      );
      // What the edit form sends for its disabled locked fields:
      // the stored values, unchanged, plus a new title.
      const res = await owner.patch(`/api/v1/listings/${listing.id}`, {
        title: `Locked Unchanged Renamed ${RUN}`,
        pickupArea: 'Dhanmondi, Dhaka',
        lendingMode: 'FEE',
        optionalFee: 100,
        rules: 'Return by 6pm.',
      });
      expect(res.status).toBe(200);
      expect(asListing(res).title).toBe(`Locked Unchanged Renamed ${RUN}`);
      expect(asListing(res).optionalFee).toBe('100');
    });

    it('switching FEE to FREE clears the stored fee; FREE with a fee is rejected', async () => {
      const listing = await createListing(owner, {
        title: `Fee To Free ${RUN}`,
        lendingMode: 'FEE',
        optionalFee: 250,
      });
      const freed = await owner.patch(`/api/v1/listings/${listing.id}`, {
        lendingMode: 'FREE',
      });
      expect(freed.status).toBe(200);
      expect(asListing(freed).lendingMode).toBe('FREE');
      expect(asListing(freed).optionalFee).toBeNull();
      const listing2 = await createListing(owner, {
        title: `Free With Fee ${RUN}`,
        lendingMode: 'FEE',
        optionalFee: 250,
      });
      const rejected = await owner.patch(`/api/v1/listings/${listing2.id}`, {
        lendingMode: 'FREE',
        optionalFee: 50,
      });
      expect(rejected.status).toBe(400);
      expect(rejected.body.code).toBe('VALIDATION_ERROR');
    });

    it('a pending booking does not lock the terms', async () => {
      const listing = await createListing(owner, { title: `Pending No Lock ${RUN}` });
      await publishListing(owner, listing.id);
      await insertBooking(
        listing.id,
        ownerId,
        borrowerId,
        'PENDING',
        '2031-09-10T00:00:00.000Z',
        '2031-09-12T00:00:00.000Z',
      );
      const res = await owner.patch(`/api/v1/listings/${listing.id}`, {
        pickupArea: 'Uttara, Dhaka',
      });
      expect(res.status).toBe(200);
      expect(asListing(res).pickupArea).toBe('Uttara, Dhaka');
    });

    it('an approved booking locks the fee currency too (HTTP and service)', async () => {
      // Follow-up (review §1): a currency-only edit on an
      // approved paid listing used to succeed (300 BDT became
      // 300 USD). The currency is part of the agreed terms and
      // must be refused like an amount change, with the stored
      // values left unchanged.
      const listing = await createListing(owner, {
        title: `Locked Currency ${RUN}`,
        lendingMode: 'FEE',
        optionalFee: 300,
        feeCurrency: 'BDT',
        depositAmount: 1000,
        rules: 'Return by 6pm.',
        includedAccessories: 'Charger and case.',
      });
      await publishListing(owner, listing.id);
      await insertBooking(
        listing.id,
        ownerId,
        borrowerId,
        'APPROVED',
        '2031-10-10T00:00:00.000Z',
        '2031-10-12T00:00:00.000Z',
      );
      const currencyOnly = await owner.patch(`/api/v1/listings/${listing.id}`, {
        feeCurrency: 'USD',
      });
      expect(currencyOnly.status).toBe(409);
      expect(currencyOnly.body.code).toBe('BOOKING_TERMS_LOCKED');
      expect(currencyOnly.body.details).toEqual([
        { field: 'feeCurrency', message: 'This field is locked by an approved booking.' },
      ]);
      // Every other protected term is refused the same way.
      for (const body of [
        { optionalFee: 301 },
        { lendingMode: 'FREE' },
        { rules: 'New rules.' },
        { includedAccessories: 'Nothing.' },
        { pickupArea: 'Elsewhere, Dhaka' },
        { depositAmount: 2000 },
      ]) {
        const res = await owner.patch(`/api/v1/listings/${listing.id}`, body);
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('BOOKING_TERMS_LOCKED');
      }
      // Nothing changed, and a permitted edit still works.
      const stored = await ctx.prisma.listing.findUniqueOrThrow({ where: { id: listing.id } });
      expect(stored.feeCurrency).toBe('BDT');
      expect(Number(stored.optionalFee)).toBe(300);
      expect(Number(stored.depositAmount)).toBe(1000);
      expect(stored.lendingMode).toBe('FEE');
      expect(stored.rules).toBe('Return by 6pm.');
      expect(stored.includedAccessories).toBe('Charger and case.');
      expect(stored.pickupArea).toBe('Dhanmondi, Dhaka');
      const titleOk = await owner.patch(`/api/v1/listings/${listing.id}`, {
        title: `Locked Currency Renamed ${RUN}`,
      });
      expect(titleOk.status).toBe(200);
      // Service integration: the same refusal without HTTP.
      const service = ctx.app.get(ListingsService);
      await expect(
        service.updateListing(ownerId, listing.id, { feeCurrency: 'USD' }),
      ).rejects.toMatchObject({
        response: { code: 'BOOKING_TERMS_LOCKED' },
      });
      const after = await ctx.prisma.listing.findUniqueOrThrow({ where: { id: listing.id } });
      expect(after.feeCurrency).toBe('BDT');
    });

    it('approval queued before a rules edit wins: the edit is refused (deterministic overlap)', async () => {
      // Follow-up (review §1): approval and a terms edit used to
      // both succeed. A third connection holds the listing row;
      // approval queues first, the rules edit second; on release
      // the approval commits and the edit must then see the
      // approved booking and refuse. The barrier is observed
      // through pg_stat_activity, never a bare sleep.
      const listing = await createListing(owner, {
        title: `Overlap Terms ${RUN}`,
        lendingMode: 'FEE',
        optionalFee: 300,
        feeCurrency: 'BDT',
        rules: 'Original rules.',
      });
      await publishListing(owner, listing.id);
      const bookingId = await insertBooking(
        listing.id,
        ownerId,
        borrowerId,
        'PENDING',
        '2031-11-10T00:00:00.000Z',
        '2031-11-12T00:00:00.000Z',
      );
      const holder = await holdListingLock(listing.id);
      try {
        const approvePromise = owner.post(`/api/v1/bookings/${bookingId}/approve`, {});
        await waitForLockWaiters(ctx.prisma, 1);
        const patchPromise = owner.patch(`/api/v1/listings/${listing.id}`, {
          rules: 'Replacement rules.',
        });
        await waitForLockWaiters(ctx.prisma, 2);
        holder.release();
        const [approved, patched] = await Promise.all([approvePromise, patchPromise]);
        expect(approved.status).toBe(200);
        expect(patched.status).toBe(409);
        expect(patched.body.code).toBe('BOOKING_TERMS_LOCKED');
      } finally {
        holder.release();
        await holder.done;
      }
      const booking = await ctx.prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
      expect(booking.status).toBe('APPROVED');
      const stored = await ctx.prisma.listing.findUniqueOrThrow({ where: { id: listing.id } });
      expect(stored.rules).toBe('Original rules.');
      expect(stored.feeCurrency).toBe('BDT');
    });
  });

  describe('delete', () => {
    it('refuses deletion while a pending booking exists; succeeds after it is gone', async () => {
      const listing = await createListing(owner, { title: `Delete Blocked ${RUN}` });
      await publishListing(owner, listing.id);
      const bookingId = await insertBooking(
        listing.id,
        ownerId,
        borrowerId,
        'PENDING',
        '2031-10-10T00:00:00.000Z',
        '2031-10-12T00:00:00.000Z',
      );
      const blocked = await owner.delete(`/api/v1/listings/${listing.id}`, {});
      expect(blocked.status).toBe(409);
      expect(blocked.body.code).toBe('LISTING_HAS_ACTIVE_BOOKING');
      await ctx.prisma.booking.delete({ where: { id: bookingId } });
      const deleted = await owner.delete(`/api/v1/listings/${listing.id}`, {});
      expect(deleted.status).toBe(200);
      expect((await owner.get(`/api/v1/listings/${listing.slug}`)).status).toBe(404);
      const guest = new TestClient(ctx.server);
      expect(
        asList(await guest.get(`/api/v1/listings?q=${encodeURIComponent(`Delete Blocked ${RUN}`)}`))
          .total,
      ).toBe(0);
    });

    it('archiving keeps the booking history', async () => {
      const listing = await createListing(owner, { title: `Archive History ${RUN}` });
      await publishListing(owner, listing.id);
      await insertBooking(
        listing.id,
        ownerId,
        borrowerId,
        'COMPLETED',
        '2031-11-10T00:00:00.000Z',
        '2031-11-12T00:00:00.000Z',
      );
      const archived = await owner.post(`/api/v1/listings/${listing.id}/archive`, {});
      expect(archived.status).toBe(200);
      const bookings = await ctx.prisma.booking.findMany({ where: { listingId: listing.id } });
      expect(bookings).toHaveLength(1);
      expect(bookings[0].status).toBe('COMPLETED');
      expect((await owner.get(`/api/v1/listings/${listing.slug}`)).status).toBe(200);
    });
  });

  describe('images', () => {
    it('uploads a PNG, serves it back, and records it on the listing', async () => {
      const listing = await createListing(owner, { title: `Image Upload ${RUN}` });
      const before = await countUploadFiles();
      const res = await owner.attachImage(listing.id, PNG_1X1, 'pixel.png', 'A tiny pixel');
      expect(res.status).toBe(201);
      const image = res.body as unknown as E2EListingImage;
      expect(image.altText).toBe('A tiny pixel');
      expect(image.url).toContain(`/api/v1/listings/${listing.slug}/images/`);
      expect(await countUploadFiles()).toBe(before + 1);
      const served = await owner.get(image.url);
      expect(served.status).toBe(200);
      expect(served.headers['content-type']).toContain('image/png');
      // The web app embeds this image cross-origin; Helmet's
      // default CORP same-origin made browsers refuse it (the
      // photo rendered as a broken image). Regression test.
      expect(served.headers['cross-origin-resource-policy']).toBe('cross-origin');
      const bytes = served.body as unknown as Buffer;
      expect(Buffer.isBuffer(bytes)).toBe(true);
      expect(bytes.length).toBeGreaterThan(0);
      const detail = await owner.get(`/api/v1/listings/${listing.slug}`);
      expect(asListing(detail).images).toHaveLength(1);
    });

    it('serves a seed SVG image to guests', async () => {
      const guest = new TestClient(ctx.server);
      const detail = await guest.get('/api/v1/listings/canon-eos-2000d-dslr');
      const imageId = asListing(detail).images[0].id;
      const served = await guest.get(`/api/v1/listings/canon-eos-2000d-dslr/images/${imageId}`);
      expect(served.status).toBe(200);
      expect(served.headers['content-type']).toContain('image/svg+xml');
      const bytes = served.body as unknown as Buffer;
      expect(bytes.toString('utf8').startsWith('<svg')).toBe(true);
    });

    it('a draft image is 404 for guests, 200 for the owner', async () => {
      const listing = await createListing(owner, { title: `Draft Image ${RUN}` });
      const uploaded = await owner.attachImage(listing.id, PNG_1X1, 'pixel.png');
      expect(uploaded.status).toBe(201);
      const image = uploaded.body as unknown as E2EListingImage;
      const guest = new TestClient(ctx.server);
      expect((await guest.get(image.url)).status).toBe(404);
      const ownerView = await owner.get(image.url);
      expect(ownerView.status).toBe(200);
      // Owner-only draft images must never sit in a shared cache.
      expect(ownerView.headers['cache-control']).toBe('private, no-store');
    });

    it('a published image is publicly cacheable', async () => {
      const listing = await createListing(owner, { title: `Public Image ${RUN}` });
      const uploaded = await owner.attachImage(listing.id, PNG_1X1, 'pixel.png');
      expect(uploaded.status).toBe(201);
      const image = uploaded.body as unknown as E2EListingImage;
      await publishListing(owner, listing.id);
      const guest = new TestClient(ctx.server);
      const served = await guest.get(image.url);
      expect(served.status).toBe(200);
      expect(served.headers['cache-control']).toBe('public, max-age=86400');
    });

    it('rejects text and SVG files, and leaves no orphan file or row', async () => {
      const listing = await createListing(owner, { title: `Bad Image ${RUN}` });
      const filesBefore = await countUploadFiles();
      const text = await owner.attachImage(listing.id, Buffer.from('hello world'), 'note.txt');
      expect(text.status).toBe(400);
      expect(text.body.code).toBe('INVALID_IMAGE');
      // PNG bytes named .jpg: the declared type disagrees with
      // the detected signature (correction C, blueprint §12.4).
      const mismatched = await owner.attachImage(listing.id, PNG_1X1, 'pixel.jpg');
      expect(mismatched.status).toBe(400);
      expect(mismatched.body.code).toBe('INVALID_IMAGE');
      const svg = await owner.attachImage(
        listing.id,
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
        'drawing.svg',
      );
      expect(svg.status).toBe(400);
      expect(svg.body.code).toBe('INVALID_IMAGE');
      expect(await countUploadFiles()).toBe(filesBefore);
      const detail = await owner.get(`/api/v1/listings/${listing.slug}`);
      expect(asListing(detail).images).toHaveLength(0);
    });

    it('rejects a truncated PNG whose header looks valid', async () => {
      const listing = await createListing(owner, { title: `Truncated Image ${RUN}` });
      const big = await sharp({
        create: { width: 64, height: 64, channels: 3, background: { r: 9, g: 9, b: 9 } },
      })
        .png()
        .toBuffer();
      const truncated = big.subarray(0, Math.floor(big.length / 2));
      const res = await owner.attachImage(listing.id, truncated, 'broken.png');
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_IMAGE');
    });

    it('rejects an oversized file with 413', async () => {
      const listing = await createListing(owner, { title: `Huge Image ${RUN}` });
      const huge = Buffer.alloc(6 * 1024 * 1024, 0);
      PNG_1X1.copy(huge, 0);
      const res = await owner.attachImage(listing.id, huge, 'huge.png');
      expect(res.status).toBe(413);
      expect(res.body.code).toBe('FILE_TOO_LARGE');
    });

    it('rejects an upload with no file, and a stranger cannot upload', async () => {
      const listing = await createListing(owner, { title: `No File ${RUN}` });
      const noFile = await owner.attachImage(listing.id, Buffer.alloc(0), 'empty.png');
      expect(noFile.status).toBe(400);
      await publishListing(owner, listing.id);
      const stranger = await other.attachImage(listing.id, PNG_1X1, 'pixel.png');
      expect(stranger.status).toBe(403);
    });

    it('enforces the 8-image limit', async () => {
      const listing = await createListing(owner, { title: `Eight Images ${RUN}` });
      for (let i = 0; i < 8; i += 1) {
        const res = await owner.attachImage(listing.id, PNG_1X1, `pixel-${i}.png`);
        expect(res.status).toBe(201);
      }
      const ninth = await owner.attachImage(listing.id, PNG_1X1, 'pixel-9.png');
      expect(ninth.status).toBe(409);
      expect(ninth.body.code).toBe('IMAGE_LIMIT_REACHED');
    });

    it('upload is rate-limited: the 61st image upload in a minute is 429, then allowed again after a reset', async () => {
      // Correction (review C, blueprint §12.5; second self-review
      // F-1): 60 uploads per minute per IP. One upload per fresh
      // listing, so the 8-image-per-listing limit is never the
      // thing under test.
      for (let i = 0; i < 60; i += 1) {
        const listing = await createListing(owner, { title: `Rate Limit Upload ${RUN} ${i}` });
        const res = await owner.attachImage(listing.id, PNG_1X1, 'pixel.png');
        expect(res.status).toBe(201);
      }
      const limitedListing = await createListing(owner, {
        title: `Rate Limit Upload ${RUN} limited`,
      });
      const limited = await owner.attachImage(limitedListing.id, PNG_1X1, 'pixel.png');
      expect(limited.status).toBe(429);
      expect((limited.body as { code?: string }).code).toBe('RATE_LIMITED');
      expect(limited.headers['retry-after']).toBeDefined();
      ctx.rateLimits.clear();
      const again = await owner.attachImage(limitedListing.id, PNG_1X1, 'pixel.png');
      expect(again.status).toBe(201);
    });

    it('re-encodes a large image down to 1600px and strips EXIF', async () => {
      const listing = await createListing(owner, { title: `Re-encode ${RUN}` });
      const big = await sharp({
        create: { width: 2000, height: 1000, channels: 3, background: { r: 40, g: 80, b: 120 } },
      })
        .png()
        .toBuffer();
      const uploaded = await owner.attachImage(listing.id, big, 'big.png');
      expect(uploaded.status).toBe(201);
      const image = uploaded.body as unknown as E2EListingImage;
      const served = await owner.get(image.url);
      const bytes = served.body as unknown as Buffer;
      const meta = await sharp(bytes).metadata();
      expect(meta.width).toBe(1600);
      expect(meta.height).toBe(800);

      const withExif = await sharp({
        create: { width: 8, height: 8, channels: 3, background: { r: 200, g: 100, b: 50 } },
      })
        .jpeg()
        .withMetadata({ exif: { IFD0: { Make: 'BorrowBoxTestCamera' } } })
        .toBuffer();
      const uploadedJpeg = await owner.attachImage(listing.id, withExif, 'photo.jpg');
      expect(uploadedJpeg.status).toBe(201);
      const jpegImage = uploadedJpeg.body as unknown as E2EListingImage;
      const servedJpeg = await owner.get(jpegImage.url);
      const jpegBytes = servedJpeg.body as unknown as Buffer;
      expect(jpegBytes.includes(Buffer.from('BorrowBoxTestCamera'))).toBe(false);
    });

    it('deletes an image and its file', async () => {
      const listing = await createListing(owner, { title: `Delete Image ${RUN}` });
      const uploaded = await owner.attachImage(listing.id, PNG_1X1, 'pixel.png');
      const image = uploaded.body as unknown as E2EListingImage;
      const filesBefore = await countUploadFiles();
      const res = await owner.delete(`/api/v1/listings/${listing.id}/images/${image.id}`, {});
      expect(res.status).toBe(200);
      expect((await owner.get(image.url)).status).toBe(404);
      expect(await countUploadFiles()).toBe(filesBefore - 1);
      const again = await owner.delete(`/api/v1/listings/${listing.id}/images/${image.id}`, {});
      expect(again.status).toBe(404);
    });

    it('refuses image changes on an archived listing', async () => {
      const listing = await createListing(owner, { title: `Archived Image ${RUN}` });
      await owner.post(`/api/v1/listings/${listing.id}/archive`, {});
      const res = await owner.attachImage(listing.id, PNG_1X1, 'pixel.png');
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('LISTING_STATUS_INVALID');
    });
  });

  describe('availability blocks', () => {
    it('replaces blocks, shows reasons to the owner only, and lists booked ranges', async () => {
      const listing = await createListing(owner, { title: `Blocks ${RUN}` });
      await publishListing(owner, listing.id);
      await insertBooking(
        listing.id,
        ownerId,
        borrowerId,
        'APPROVED',
        '2031-12-10T00:00:00.000Z',
        '2031-12-12T00:00:00.000Z',
      );
      const put = await owner.put(`/api/v1/listings/${listing.id}/availability-blocks`, {
        blocks: [
          {
            startAt: '2031-12-01T00:00:00.000Z',
            endAt: '2031-12-03T00:00:00.000Z',
            reason: 'On holiday',
          },
        ],
      });
      expect(put.status).toBe(200);
      const guest = new TestClient(ctx.server);
      const asGuest = asAvailability(
        await guest.get(`/api/v1/listings/${listing.id}/availability`),
      );
      expect(asGuest.blocks).toHaveLength(1);
      expect(asGuest.blocks[0].reason).toBeUndefined();
      expect(asGuest.bookedRanges).toEqual([
        { startAt: '2031-12-10T00:00:00.000Z', endAt: '2031-12-12T00:00:00.000Z' },
      ]);
      const asOwner = asAvailability(
        await owner.get(`/api/v1/listings/${listing.id}/availability`),
      );
      expect(asOwner.blocks[0].reason).toBe('On holiday');
      // Replacing with an empty set clears the blocks.
      const cleared = await owner.put(`/api/v1/listings/${listing.id}/availability-blocks`, {
        blocks: [],
      });
      expect(cleared.status).toBe(200);
      expect(
        asAvailability(await owner.get(`/api/v1/listings/${listing.id}/availability`)).blocks,
      ).toEqual([]);
    });

    it('rejects overlapping, reversed and past blocks', async () => {
      const listing = await createListing(owner, { title: `Bad Blocks ${RUN}` });
      const overlapping = await owner.put(`/api/v1/listings/${listing.id}/availability-blocks`, {
        blocks: [
          { startAt: '2031-12-01T00:00:00.000Z', endAt: '2031-12-05T00:00:00.000Z' },
          { startAt: '2031-12-04T00:00:00.000Z', endAt: '2031-12-08T00:00:00.000Z' },
        ],
      });
      expect(overlapping.status).toBe(400);
      const reversed = await owner.put(`/api/v1/listings/${listing.id}/availability-blocks`, {
        blocks: [{ startAt: '2031-12-05T00:00:00.000Z', endAt: '2031-12-01T00:00:00.000Z' }],
      });
      expect(reversed.status).toBe(400);
      const past = await owner.put(`/api/v1/listings/${listing.id}/availability-blocks`, {
        blocks: [{ startAt: '2020-01-01T00:00:00.000Z', endAt: '2020-01-02T00:00:00.000Z' }],
      });
      expect(past.status).toBe(400);
    });

    it('rejects a block over a confirmed booking', async () => {
      const listing = await createListing(owner, { title: `Block Clash ${RUN}` });
      await publishListing(owner, listing.id);
      await insertBooking(
        listing.id,
        ownerId,
        borrowerId,
        'APPROVED',
        '2031-12-10T00:00:00.000Z',
        '2031-12-12T00:00:00.000Z',
      );
      const res = await owner.put(`/api/v1/listings/${listing.id}/availability-blocks`, {
        blocks: [{ startAt: '2031-12-11T00:00:00.000Z', endAt: '2031-12-13T00:00:00.000Z' }],
      });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('AVAILABILITY_CONFLICT');
    });

    it('a stranger cannot manage blocks; availability of a draft is 404 for guests', async () => {
      const listing = await createListing(owner, { title: `Stranger Blocks ${RUN}` });
      const stranger = await other.put(`/api/v1/listings/${listing.id}/availability-blocks`, {
        blocks: [],
      });
      expect(stranger.status).toBe(404);
      const guest = new TestClient(ctx.server);
      expect((await guest.get(`/api/v1/listings/${listing.id}/availability`)).status).toBe(404);
    });
  });

  describe('my listings', () => {
    it('lists the owner’s listings in every status, and nothing of others', async () => {
      const draft = await createListing(owner, { title: `Mine Draft ${RUN}` });
      const published = await createListing(owner, { title: `Mine Published ${RUN}` });
      await publishListing(owner, published.id);
      const mine = asList(await owner.get('/api/v1/listings/mine?limit=50'));
      const ids = mine.items.map((item) => item.id);
      expect(ids).toContain(draft.id);
      expect(ids).toContain(published.id);
      const draftsOnly = asList(await owner.get('/api/v1/listings/mine?status=DRAFT&limit=50'));
      expect(draftsOnly.items.map((item) => item.id)).toContain(draft.id);
      expect(draftsOnly.items.map((item) => item.id)).not.toContain(published.id);
      const others = asList(await other.get('/api/v1/listings/mine?limit=50'));
      expect(others.items.map((item) => item.id)).not.toContain(draft.id);
      expect(others.items.map((item) => item.id)).not.toContain(published.id);
      const guest = new TestClient(ctx.server);
      expect((await guest.get('/api/v1/listings/mine')).status).toBe(401);
    });
  });

  describe('suspended users', () => {
    it('a suspended user loses the session and cannot create listings', async () => {
      const suspended = await registerClient(
        ctx.server,
        testEmail(LISTINGS_TEST_PREFIX),
        'TestPassword123456',
        'Suspended User',
      );
      const me = await suspended.get('/api/v1/users/me');
      const suspendedId = (me.body as unknown as E2EListingBody).id;
      await ctx.prisma.user.update({
        where: { id: suspendedId },
        data: { status: 'SUSPENDED' },
      });
      const res = await suspended.post(
        '/api/v1/listings',
        validCreateBody({ categoryId: categoryIdBySlug.get('books') }),
      );
      expect(res.status).toBe(401);
    });
  });
});
