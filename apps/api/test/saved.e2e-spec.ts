import { randomUUID } from 'node:crypto';
import {
  SAVED_TEST_PREFIX,
  TestClient,
  cleanupTestUsers,
  createAuthTestApp,
  registerClient,
  testEmail,
  type AuthTestApp,
  type TestResponse,
} from './auth-test-utils';
import { runScopedPrefix } from './test-db-setup';

/**
 * Saved items e2e (blueprint §7.2) + the Phase 9 LIMITED listing
 * write check (Phase 8 review note).
 *
 * Runs against the development database (seeded demo data). Uses
 * its own users (saved-e2e- prefix) and its own listings, and
 * cleans up after itself. Seed rows are never modified.
 */

const RUN = randomUUID().slice(0, 8);
const PASSWORD = 'TestPassword123456';

/** A valid 1x1 PNG (same bytes as the listings spec). */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

interface E2EListing {
  id: string;
  slug: string;
  status: string;
  [key: string]: unknown;
}

interface E2ESavedList {
  items: E2EListing[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

function asListing(res: TestResponse): E2EListing {
  return res.body as unknown as E2EListing;
}

function asSavedList(res: TestResponse): E2ESavedList {
  return res.body as unknown as E2ESavedList;
}

function asSavedFlag(res: TestResponse): { saved: boolean; listingId: string } {
  return res.body as unknown as { saved: boolean; listingId: string };
}

describe('saved items e2e', () => {
  let ctx: AuthTestApp;
  let owner: TestClient;
  let saver: TestClient;
  let other: TestClient;
  let ownerId: string;
  let saverId: string;
  let categoryId: string;

  async function cleanupListings(deleteUsers = false): Promise<void> {
    const listings = await ctx.prisma.listing.findMany({
      where: { owner: { email: { startsWith: runScopedPrefix(SAVED_TEST_PREFIX) } } },
      select: { id: true },
    });
    const ids = listings.map((listing) => listing.id);
    // Saves cascade with the listing, but delete them explicitly
    // first so no row can outlive the cleanup.
    await ctx.prisma.savedItem.deleteMany({ where: { listingId: { in: ids } } });
    await ctx.prisma.listing.deleteMany({ where: { id: { in: ids } } });
    if (deleteUsers) await cleanupTestUsers(ctx.prisma, SAVED_TEST_PREFIX);
  }

  async function createPublishedListing(client: TestClient): Promise<E2EListing> {
    const createRes = await client.post('/api/v1/listings', {
      title: `Phase9 Saved Item ${RUN}`,
      description: 'A test listing created by the Phase 9 saved e2e spec.',
      categoryId,
      condition: 'GOOD',
      lendingMode: 'FREE',
      pickupArea: 'Dhanmondi, Dhaka',
    });
    expect(createRes.status).toBe(201);
    const listing = asListing(createRes);
    const publishRes = await client.post(`/api/v1/listings/${listing.id}/publish`, {});
    expect(publishRes.status).toBe(200);
    return asListing(publishRes);
  }

  async function createDraftListing(client: TestClient): Promise<E2EListing> {
    const createRes = await client.post('/api/v1/listings', {
      title: `Phase9 Saved Draft ${RUN}`,
      description: 'A draft listing created by the Phase 9 saved e2e spec.',
      categoryId,
      condition: 'GOOD',
      lendingMode: 'FREE',
      pickupArea: 'Dhanmondi, Dhaka',
    });
    expect(createRes.status).toBe(201);
    return asListing(createRes);
  }

  beforeAll(async () => {
    ctx = await createAuthTestApp();
    owner = await registerClient(ctx.server, testEmail(SAVED_TEST_PREFIX), PASSWORD, 'Saved Owner');
    saver = await registerClient(ctx.server, testEmail(SAVED_TEST_PREFIX), PASSWORD, 'Saved Saver');
    other = await registerClient(ctx.server, testEmail(SAVED_TEST_PREFIX), PASSWORD, 'Saved Other');
    const ownerMe = await owner.get('/api/v1/users/me');
    ownerId = (ownerMe.body as unknown as { id: string }).id;
    const saverMe = await saver.get('/api/v1/users/me');
    saverId = (saverMe.body as unknown as { id: string }).id;
    const categories = await ctx.prisma.category.findMany({ select: { id: true }, take: 1 });
    categoryId = categories[0].id;
  });

  afterEach(async () => {
    await cleanupListings(false);
  });

  afterAll(async () => {
    await cleanupListings(true);
    await ctx.app.close();
  });

  test('save is idempotent, the list shows the saved listing, unsave removes it', async () => {
    const listing = await createPublishedListing(owner);
    const save1 = await saver.post(`/api/v1/saved/${listing.id}`, {});
    expect(save1.status).toBe(200);
    expect(asSavedFlag(save1)).toEqual({ saved: true, listingId: listing.id });
    const save2 = await saver.post(`/api/v1/saved/${listing.id}`, {});
    expect(save2.status).toBe(200);
    const check = await saver.get(`/api/v1/saved/${listing.id}`);
    expect(check.status).toBe(200);
    expect(asSavedFlag(check).saved).toBe(true);
    const list = await saver.get('/api/v1/saved');
    expect(list.status).toBe(200);
    const body = asSavedList(list);
    expect(body.total).toBe(1);
    expect(body.items).toHaveLength(1);
    expect(body.items[0].id).toBe(listing.id);
    const unsave = await saver.delete(`/api/v1/saved/${listing.id}`, {});
    expect(unsave.status).toBe(200);
    expect(asSavedFlag(unsave)).toEqual({ saved: false, listingId: listing.id });
    const unsaveAgain = await saver.delete(`/api/v1/saved/${listing.id}`, {});
    expect(unsaveAgain.status).toBe(200);
    const listAfter = await saver.get('/api/v1/saved');
    expect(asSavedList(listAfter).total).toBe(0);
  });

  test('saves are private: another user sees an empty list and saved=false', async () => {
    const listing = await createPublishedListing(owner);
    const save = await saver.post(`/api/v1/saved/${listing.id}`, {});
    expect(save.status).toBe(200);
    const otherList = await other.get('/api/v1/saved');
    expect(asSavedList(otherList).total).toBe(0);
    const otherCheck = await other.get(`/api/v1/saved/${listing.id}`);
    expect(otherCheck.status).toBe(200);
    expect(asSavedFlag(otherCheck).saved).toBe(false);
  });

  test('a draft listing cannot be saved (404, like the detail page)', async () => {
    const draft = await createDraftListing(owner);
    const res = await saver.post(`/api/v1/saved/${draft.id}`, {});
    expect(res.status).toBe(404);
    expect((res.body as { code: string }).code).toBe('NOT_FOUND');
  });

  test('a paused listing drops out of the saved list without an error', async () => {
    const listing = await createPublishedListing(owner);
    const save = await saver.post(`/api/v1/saved/${listing.id}`, {});
    expect(save.status).toBe(200);
    const pause = await owner.post(`/api/v1/listings/${listing.id}/pause`, {});
    expect(pause.status).toBe(200);
    const list = await saver.get('/api/v1/saved');
    expect(list.status).toBe(200);
    expect(asSavedList(list).total).toBe(0);
    // The save row is still there: publishing again restores it.
    const publish = await owner.post(`/api/v1/listings/${listing.id}/publish`, {});
    expect(publish.status).toBe(200);
    const listAgain = await saver.get('/api/v1/saved');
    expect(asSavedList(listAgain).total).toBe(1);
  });

  test('a guest gets 401 on every saved route', async () => {
    const listing = await createPublishedListing(owner);
    const guest = new TestClient(ctx.server);
    await guest.get('/api/v1/health/live'); // CSRF cookie, so the 401 is the auth guard, not CSRF
    expect((await guest.get('/api/v1/saved')).status).toBe(401);
    expect((await guest.get(`/api/v1/saved/${listing.id}`)).status).toBe(401);
    expect((await guest.post(`/api/v1/saved/${listing.id}`, {})).status).toBe(401);
    expect((await guest.delete(`/api/v1/saved/${listing.id}`, {})).status).toBe(401);
  });

  test('an unknown listing id is 404 on check and save', async () => {
    const missing = '00000000-0000-4000-8000-000000000000';
    expect((await saver.get(`/api/v1/saved/${missing}`)).status).toBe(404);
    expect((await saver.post(`/api/v1/saved/${missing}`, {})).status).toBe(404);
  });

  test('a LIMITED user cannot save (409 ACCOUNT_NOT_ACTIVE)', async () => {
    const listing = await createPublishedListing(owner);
    await ctx.prisma.user.update({ where: { id: saverId }, data: { status: 'LIMITED' } });
    try {
      const res = await saver.post(`/api/v1/saved/${listing.id}`, {});
      expect(res.status).toBe(409);
      expect((res.body as { code: string }).code).toBe('ACCOUNT_NOT_ACTIVE');
    } finally {
      await ctx.prisma.user.update({ where: { id: saverId }, data: { status: 'ACTIVE' } });
    }
  });

  test('a LIMITED owner cannot update, change status or upload an image (409)', async () => {
    const listing = await createPublishedListing(owner);
    await ctx.prisma.user.update({ where: { id: ownerId }, data: { status: 'LIMITED' } });
    try {
      const update = await owner.patch(`/api/v1/listings/${listing.id}`, {
        title: 'Phase9 Saved Item Renamed',
      });
      expect(update.status).toBe(409);
      expect((update.body as { code: string }).code).toBe('ACCOUNT_NOT_ACTIVE');
      const pause = await owner.post(`/api/v1/listings/${listing.id}/pause`, {});
      expect(pause.status).toBe(409);
      expect((pause.body as { code: string }).code).toBe('ACCOUNT_NOT_ACTIVE');
      const upload = await owner.attachFile(
        `/api/v1/listings/${listing.id}/images`,
        PNG_1X1,
        'pixel.png',
      );
      expect(upload.status).toBe(409);
      expect((upload.body as { code: string }).code).toBe('ACCOUNT_NOT_ACTIVE');
    } finally {
      await ctx.prisma.user.update({ where: { id: ownerId }, data: { status: 'ACTIVE' } });
    }
  });
});
