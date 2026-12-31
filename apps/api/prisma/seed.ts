/**
 * BorrowBox development seed (blueprint §22).
 *
 * Idempotent: running it repeatedly never creates duplicate records.
 * Rows use stable keys. Legacy demo events are checked before repair.
 * Repeated runs keep the surviving IDs and refresh the timeline.
 *
 * Synthetic data only — no real people, phone numbers, addresses or
 * photos. Listing images are local placeholder SVGs in
 * prisma/seed-assets/ until real upload storage lands (Phase 4).
 *
 * Demo accounts (local only, never production):
 *   ayesha.demo@borrowbox.local / DemoPass123!
 *   tanvir.demo@borrowbox.local / DemoPass123!
 *   nusrat.demo@borrowbox.local / DemoPass123!
 *
 * Safety (Phase 2 review, section 1):
 * - Refuses to run unless NODE_ENV is explicitly "development" or
 *   "test" (missing or production both refuse).
 * - Refuses unless DATABASE_URL names the local borrowbox or
 *   borrowbox_test database. A remote or production target is never
 *   seeded.
 * - A demo email that already belongs to a real account (its
 *   password does not match the demo password) is never overwritten:
 *   the seed throws instead of resetting that user's password.
 *   The same rule applies to listings: a slug owned by someone else
 *   is never taken over.
 * - Booking owners are derived from their listing, never written
 *   by hand, so a booking can never name the wrong owner.
 * - Every timestamp follows one consistent UTC timeline: a booking
 *   is requested before it is approved, approved before handover,
 *   handed over before its return is requested, and returned before
 *   it completes. Each state transition is recorded exactly once.
 *
 * Run with:  npm run db:seed   (or: npx prisma db seed)
 * Both run the seed in-process with `node --import tsx` and load
 * the monorepo root .env themselves, so the command works from a
 * fresh checkout from either the repo root or apps/api.
 */
import { createPrismaClient } from '../src/database/prisma-client';
import type { BookingEvent, LendingMode, ListingCondition } from '../src/generated/prisma/client';
import * as bcrypt from 'bcryptjs';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Loads the monorepo root .env for keys not already set in the
 * environment. The seed is run from apps/api (prisma db seed) or
 * from the repo root (npm run db:seed), and neither Prisma nor Node
 * loads a .env from the repo root in those cases — so the seed loads
 * it itself. Existing environment variables (CI) always win.
 * Runs before the PrismaClient below is constructed.
 */
function loadRootEnv(): void {
  const envPath = join(__dirname, '..', '..', '..', '.env');
  let content: string;
  try {
    content = readFileSync(envPath, 'utf8');
  } catch {
    return;
  }
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}
loadRootEnv();

/**
 * The seed's own client, exported so tests can disconnect it after
 * importing the module (otherwise Jest would hang on the open pool).
 */
export const seedPrisma = createPrismaClient(process.env.DATABASE_URL ?? '');
const prisma = seedPrisma;

const DEMO_PASSWORD = 'DemoPass123!';

const DAYS = 24 * 60 * 60 * 1000;

/** Noon UTC, `days` from now — keeps seeded dates valid over time. */
function daysFromNow(days: number): Date {
  const d = new Date(Date.now() + days * DAYS);
  d.setUTCHours(12, 0, 0, 0);
  return d;
}

/** UTC date `days` from now at the given hour — the timeline helper. */
function dayHour(days: number, hour: number): Date {
  const d = daysFromNow(days);
  d.setUTCHours(hour, 0, 0, 0);
  return d;
}

// Fixed ids make the seed idempotent for rows without a natural key.
const IDS = {
  booking: {
    pending: '11111111-1111-4111-8111-111111111101',
    approved: '11111111-1111-4111-8111-111111111102',
    ready: '11111111-1111-4111-8111-111111111103',
    active: '11111111-1111-4111-8111-111111111104',
    returnRequested: '11111111-1111-4111-8111-111111111105',
    completed1: '11111111-1111-4111-8111-111111111106',
    completed2: '11111111-1111-4111-8111-111111111107',
    rejected: '11111111-1111-4111-8111-111111111108',
    cancelled: '11111111-1111-4111-8111-111111111109',
    expired: '11111111-1111-4111-8111-111111111110',
    disputed: '11111111-1111-4111-8111-111111111111',
  },
} as const;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

export async function seed(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed in production (NODE_ENV=production).');
  }
  if (process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test') {
    throw new Error(
      `Refusing to seed: NODE_ENV must be "development" or "test" ` +
        `(got ${JSON.stringify(process.env.NODE_ENV ?? null)}).`,
    );
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === '') {
    throw new Error('Refusing to seed: DATABASE_URL is not set.');
  }
  let target: URL;
  try {
    target = new URL(databaseUrl);
  } catch {
    throw new Error('Refusing to seed: DATABASE_URL is not a valid URL.');
  }
  if (!LOCAL_HOSTS.has(target.hostname.toLowerCase())) {
    throw new Error('Refusing to seed: DATABASE_URL must point at a local database.');
  }
  const targetDatabase = target.pathname.replace(/^\//, '');
  if (targetDatabase !== 'borrowbox' && targetDatabase !== 'borrowbox_test') {
    throw new Error(
      `Refusing to seed: DATABASE_URL must name the borrowbox or borrowbox_test database ` +
        `(got "${targetDatabase}").`,
    );
  }

  // Phase 3: demo passwords use the same bcrypt cost (12) as real
  // registrations (see apps/api/src/auth/password.service.ts).
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);

  // ------------------------------------------------------------------
  // Categories (blueprint §22: the eight seed categories)
  // ------------------------------------------------------------------
  const categories = [
    { name: 'Books', slug: 'books' },
    { name: 'Electronics', slug: 'electronics' },
    { name: 'Tools', slug: 'tools' },
    { name: 'Sports & Outdoors', slug: 'sports-outdoors' },
    { name: 'Home & Kitchen', slug: 'home-kitchen' },
    { name: 'Photography', slug: 'photography' },
    { name: 'Study & Office', slug: 'study-office' },
    { name: 'Other', slug: 'other' },
  ] as const;
  const categoryBySlug = new Map<string, string>();
  for (const category of categories) {
    // Repair the display name on re-seed: database tests create
    // colliding-slug categories with a lowercase name (for example
    // createCategory(prisma, 'tools') leaves name 'tools'), and the
    // CI workflow re-seeds before the browser tests, which select the
    // category by its canonical label ('Tools'). A no-op update here
    // left the corrupted name in place and every listing-creation
    // journey timed out waiting for the 'Tools' option.
    const row = await prisma.category.upsert({
      where: { slug: category.slug },
      update: { name: category.name },
      create: category,
    });
    categoryBySlug.set(category.slug, row.id);
  }
  const categoryId = (slug: string): string => {
    const id = categoryBySlug.get(slug);
    if (id === undefined) throw new Error(`missing category ${slug}`);
    return id;
  };

  // ------------------------------------------------------------------
  // Demo users (synthetic identities, local-only credentials).
  // A demo email that already exists is only touched when it is the
  // demo account itself (password matches); a real account with the
  // same email is never overwritten — the seed throws instead.
  // ------------------------------------------------------------------
  const users = [
    {
      email: 'ayesha.demo@borrowbox.local',
      displayName: 'Ayesha Rahman',
      area: 'Dhanmondi, Dhaka',
      bio: 'Physics student who loves sharing textbooks and cameras.',
    },
    {
      email: 'tanvir.demo@borrowbox.local',
      displayName: 'Tanvir Hasan',
      area: 'Agrabad, Chattogram',
      bio: 'Weekend camper and DIY fixer. My tools are your tools.',
    },
    {
      email: 'nusrat.demo@borrowbox.local',
      displayName: 'Nusrat Jahan',
      area: 'Rangpur Sadar, Rangpur',
      bio: 'Home cook and hobby photographer.',
    },
  ] as const;
  const userByEmail = new Map<string, string>();
  for (const user of users) {
    const existing = await prisma.user.findUnique({ where: { email: user.email } });
    let userId: string;
    if (existing === null) {
      const created = await prisma.user.create({
        data: {
          email: user.email,
          displayName: user.displayName,
          passwordHash,
          role: 'USER',
          status: 'ACTIVE',
          // Phase 3: demo accounts are email-verified, so the demo
          // login flow works end to end without a mail round-trip.
          emailVerifiedAt: new Date(),
        },
      });
      userId = created.id;
    } else {
      const isDemoAccount = await bcrypt.compare(DEMO_PASSWORD, existing.passwordHash);
      if (!isDemoAccount) {
        throw new Error(
          `Refusing to seed: a user with email ${user.email} already exists and is not a ` +
            `demo account. Rename or remove it before seeding.`,
        );
      }
      // Demo account: refresh the display name, never the password.
      // Mark it verified if it is not already (Phase 3).
      const updated = await prisma.user.update({
        where: { email: user.email },
        data: {
          displayName: user.displayName,
          ...(existing.emailVerifiedAt === null ? { emailVerifiedAt: new Date() } : {}),
        },
      });
      userId = updated.id;
    }
    await prisma.userProfile.upsert({
      where: { userId },
      update: { bio: user.bio, approximateArea: user.area },
      create: {
        userId,
        bio: user.bio,
        approximateArea: user.area,
        preferredContact: 'IN_APP',
        timezone: 'Asia/Dhaka',
      },
    });
    userByEmail.set(user.email, userId);
  }
  const userId = (email: string): string => {
    const id = userByEmail.get(email);
    if (id === undefined) throw new Error(`missing user ${email}`);
    return id;
  };
  const ayesha = userId('ayesha.demo@borrowbox.local');
  const tanvir = userId('tanvir.demo@borrowbox.local');
  const nusrat = userId('nusrat.demo@borrowbox.local');

  // ------------------------------------------------------------------
  // Listings (at least 12 realistic samples, blueprint §22).
  // A slug that already exists is only updated when it belongs to a
  // demo user; a listing owned by someone else is never taken over.
  // ------------------------------------------------------------------
  type ListingSeed = {
    slug: string;
    title: string;
    description: string;
    condition: ListingCondition;
    lendingMode: LendingMode;
    optionalFee?: string;
    category: string;
    owner: string;
    pickupArea: string;
    brand?: string;
    model?: string;
    replacementValue?: string;
    image: string;
  };
  const listings: ListingSeed[] = [
    {
      slug: 'introductory-physics-textbook',
      title: 'Introductory Physics Textbook',
      description:
        'University-level introductory physics textbook, 3rd edition. Clean pages, a few highlighted sections, comes with the practice problem booklet.',
      condition: 'GOOD',
      lendingMode: 'FREE',
      category: 'books',
      owner: ayesha,
      pickupArea: 'Dhanmondi, Dhaka',
      brand: 'Pearson',
      image: 'physics-textbook.svg',
    },
    {
      slug: 'canon-eos-2000d-dslr',
      title: 'Canon EOS 2000D DSLR Camera',
      description:
        'Entry-level DSLR with 18-55mm kit lens, one battery and a 32GB card. Great for learning photography or a weekend trip. Please handle with care.',
      condition: 'LIKE_NEW',
      lendingMode: 'FEE',
      optionalFee: '300.00',
      category: 'photography',
      owner: ayesha,
      pickupArea: 'Dhanmondi, Dhaka',
      brand: 'Canon',
      model: 'EOS 2000D',
      replacementValue: '45000.00',
      image: 'canon-eos-2000d.svg',
    },
    {
      slug: 'scientific-calculator-fx-991es',
      title: 'Scientific Calculator fx-991ES',
      description:
        'Casio fx-991ES PLUS scientific calculator for exams and lab work. Works perfectly, includes the slide-on cover.',
      condition: 'GOOD',
      lendingMode: 'FREE',
      category: 'study-office',
      owner: ayesha,
      pickupArea: 'Dhanmondi, Dhaka',
      brand: 'Casio',
      model: 'fx-991ES PLUS',
      image: 'scientific-calculator.svg',
    },
    {
      slug: 'portable-bluetooth-speaker',
      title: 'Portable Bluetooth Speaker',
      description:
        'Compact Bluetooth speaker with about 10 hours of battery. Good sound for a small room or a rooftop adda. Charger included.',
      condition: 'GOOD',
      lendingMode: 'FEE',
      optionalFee: '150.00',
      category: 'electronics',
      owner: ayesha,
      pickupArea: 'Dhanmondi, Dhaka',
      image: 'bluetooth-speaker.svg',
    },
    {
      slug: 'cordless-power-drill-20v',
      title: 'Cordless Power Drill 20V',
      description:
        '20V cordless drill with two batteries, charger and a set of drill bits. For home repairs and furniture assembly. Return with batteries charged, please.',
      condition: 'GOOD',
      lendingMode: 'FEE',
      optionalFee: '200.00',
      category: 'tools',
      owner: tanvir,
      pickupArea: 'Agrabad, Chattogram',
      image: 'cordless-drill.svg',
    },
    {
      slug: 'camping-tent-4-person',
      title: 'Camping Tent (4-Person)',
      description:
        'Four-person dome tent with rainfly, poles and pegs. Used twice, cleaned after every trip. Perfect for Sajek or Cox’s Bazar weekends.',
      condition: 'LIKE_NEW',
      lendingMode: 'FEE',
      optionalFee: '400.00',
      category: 'sports-outdoors',
      owner: tanvir,
      pickupArea: 'Agrabad, Chattogram',
      image: 'camping-tent.svg',
    },
    {
      slug: 'badminton-racket-set',
      title: 'Badminton Racket Set',
      description:
        'Two rackets with a tube of shuttlecocks. Strings are in good shape. For casual evening games in the para field.',
      condition: 'FAIR',
      lendingMode: 'FREE',
      category: 'sports-outdoors',
      owner: tanvir,
      pickupArea: 'Agrabad, Chattogram',
      image: 'badminton-set.svg',
    },
    {
      slug: 'soldering-iron-kit',
      title: 'Soldering Iron Kit',
      description:
        'Soldering iron with stand, solder wire and a helping-hand tool. For small electronics repairs and student projects.',
      condition: 'GOOD',
      lendingMode: 'FREE',
      category: 'tools',
      owner: tanvir,
      pickupArea: 'Agrabad, Chattogram',
      image: 'soldering-kit.svg',
    },
    {
      slug: 'rice-cooker-1-8l',
      title: 'Rice Cooker 1.8L',
      description:
        '1.8 litre rice cooker with steamer tray and measuring cup. Works perfectly — we only lend it because we got a bigger one.',
      condition: 'GOOD',
      lendingMode: 'FREE',
      category: 'home-kitchen',
      owner: nusrat,
      pickupArea: 'Rangpur Sadar, Rangpur',
      image: 'rice-cooker.svg',
    },
    {
      slug: 'camera-tripod-stand',
      title: 'Camera Tripod Stand',
      description:
        'Lightweight aluminium tripod, extends to 150cm, with a quick-release plate. Fits most DSLRs and mirrorless cameras.',
      condition: 'GOOD',
      lendingMode: 'FREE',
      category: 'photography',
      owner: nusrat,
      pickupArea: 'Rangpur Sadar, Rangpur',
      image: 'camera-tripod.svg',
    },
    {
      slug: 'english-grammar-workbook-set',
      title: 'English Grammar Workbook Set',
      description:
        'A set of three English grammar workbooks with answer keys, for SSC/HSC preparation. Some exercises are filled in pencil.',
      condition: 'FAIR',
      lendingMode: 'FREE',
      category: 'books',
      owner: nusrat,
      pickupArea: 'Rangpur Sadar, Rangpur',
      image: 'grammar-workbooks.svg',
    },
    {
      slug: 'board-game-collection',
      title: 'Board Game Collection',
      description:
        'Three family board games in one box: chess, ludo and carrom accessories. All pieces counted before every lend.',
      condition: 'GOOD',
      lendingMode: 'FREE',
      category: 'other',
      owner: nusrat,
      pickupArea: 'Rangpur Sadar, Rangpur',
      image: 'board-games.svg',
    },
  ];
  const listingBySlug = new Map<string, { id: string; ownerId: string }>();
  for (const listing of listings) {
    const existing = await prisma.listing.findUnique({ where: { slug: listing.slug } });
    let row: { id: string; ownerId: string };
    if (existing === null) {
      row = await prisma.listing.create({
        data: {
          slug: listing.slug,
          title: listing.title,
          description: listing.description,
          condition: listing.condition,
          lendingMode: listing.lendingMode,
          optionalFee: listing.optionalFee ?? null,
          categoryId: categoryId(listing.category),
          ownerId: listing.owner,
          pickupArea: listing.pickupArea,
          brand: listing.brand ?? null,
          model: listing.model ?? null,
          replacementValue: listing.replacementValue ?? null,
          status: 'PUBLISHED',
          publishedAt: daysFromNow(-30),
          images: {
            create: {
              storageKey: `seed-assets/${listing.image}`,
              altText: listing.title,
              sortOrder: 0,
            },
          },
        },
        select: { id: true, ownerId: true },
      });
    } else if (existing.ownerId !== listing.owner) {
      throw new Error(
        `Refusing to seed: listing slug ${listing.slug} already exists and belongs to ` +
          `another user. Rename or remove it before seeding.`,
      );
    } else {
      row = await prisma.listing.update({
        where: { slug: listing.slug },
        data: {
          title: listing.title,
          description: listing.description,
          condition: listing.condition,
          lendingMode: listing.lendingMode,
          optionalFee: listing.optionalFee ?? null,
          categoryId: categoryId(listing.category),
          pickupArea: listing.pickupArea,
          status: 'PUBLISHED',
          publishedAt: daysFromNow(-30),
        },
        select: { id: true, ownerId: true },
      });
    }
    listingBySlug.set(listing.slug, row);
  }
  const listingId = (slug: string): string => {
    const row = listingBySlug.get(slug);
    if (row === undefined) throw new Error(`missing listing ${slug}`);
    return row.id;
  };
  const listingOwnerId = (slug: string): string => {
    const row = listingBySlug.get(slug);
    if (row === undefined) throw new Error(`missing listing ${slug}`);
    return row.ownerId;
  };

  // ------------------------------------------------------------------
  // Availability blocks
  // ------------------------------------------------------------------
  await prisma.availabilityBlock.upsert({
    where: { id: '22222222-2222-4222-8222-222222222201' },
    update: {},
    create: {
      id: '22222222-2222-4222-8222-222222222201',
      listingId: listingId('cordless-power-drill-20v'),
      startAt: daysFromNow(10),
      endAt: daysFromNow(12),
      reason: 'Owner is out of town',
      createdById: tanvir,
      createdAt: dayHour(-1, 12),
    },
  });
  await prisma.availabilityBlock.upsert({
    where: { id: '22222222-2222-4222-8222-222222222202' },
    update: {},
    create: {
      id: '22222222-2222-4222-8222-222222222202',
      listingId: listingId('canon-eos-2000d-dslr'),
      startAt: daysFromNow(-1),
      endAt: daysFromNow(1),
      reason: 'Lens cleaning',
      createdById: ayesha,
      createdAt: dayHour(-2, 12),
    },
  });

  // ------------------------------------------------------------------
  // Bookings in every valid state, each on its own listing so the
  // overlap exclusion constraint is never tripped by the seed itself.
  //
  // The owner is DERIVED from the listing (never written by hand),
  // and every booking carries one consistent UTC timeline: the
  // request (createdAt) comes first, then approval, then the
  // ready-for-pickup and collection steps, then the return request,
  // then completion. Rejection, cancellation and expiry are dated
  // after the request as well.
  // ------------------------------------------------------------------
  type BookingSeed = {
    id: string;
    listing: string;
    borrower: string;
    status:
      | 'PENDING'
      | 'APPROVED'
      | 'READY_FOR_PICKUP'
      | 'ACTIVE'
      | 'RETURN_REQUESTED'
      | 'COMPLETED'
      | 'REJECTED'
      | 'CANCELLED'
      | 'EXPIRED'
      | 'DISPUTED';
    startDays: number;
    endDays: number;
    requestedAt: Date;
    approvedAt?: Date;
    readyAt?: Date;
    collectedAt?: Date;
    returnRequestedAt?: Date;
    completedAt?: Date;
    rejectedAt?: Date;
    cancelledAt?: Date;
    expiredAt?: Date;
    disputedAt?: Date;
  };
  const bookings: BookingSeed[] = [
    {
      id: IDS.booking.pending,
      listing: 'cordless-power-drill-20v',
      borrower: ayesha,
      status: 'PENDING',
      startDays: 3,
      endDays: 6,
      requestedAt: dayHour(1, 12),
    },
    {
      id: IDS.booking.approved,
      listing: 'canon-eos-2000d-dslr',
      borrower: tanvir,
      status: 'APPROVED',
      startDays: 7,
      endDays: 10,
      requestedAt: dayHour(5, 12),
      approvedAt: dayHour(6, 12),
    },
    {
      id: IDS.booking.ready,
      listing: 'camping-tent-4-person',
      borrower: nusrat,
      status: 'READY_FOR_PICKUP',
      startDays: 2,
      endDays: 5,
      requestedAt: dayHour(0, 12),
      approvedAt: dayHour(1, 12),
      readyAt: dayHour(2, 10),
    },
    {
      id: IDS.booking.active,
      listing: 'introductory-physics-textbook',
      borrower: tanvir,
      status: 'ACTIVE',
      startDays: -2,
      endDays: 3,
      requestedAt: dayHour(-4, 12),
      approvedAt: dayHour(-3, 12),
      readyAt: dayHour(-2, 10),
      collectedAt: dayHour(-2, 15),
    },
    {
      id: IDS.booking.returnRequested,
      listing: 'rice-cooker-1-8l',
      borrower: ayesha,
      status: 'RETURN_REQUESTED',
      startDays: -5,
      endDays: -1,
      requestedAt: dayHour(-7, 12),
      approvedAt: dayHour(-6, 12),
      readyAt: dayHour(-5, 10),
      collectedAt: dayHour(-5, 15),
      returnRequestedAt: dayHour(-1, 12),
    },
    {
      id: IDS.booking.completed1,
      listing: 'scientific-calculator-fx-991es',
      borrower: nusrat,
      status: 'COMPLETED',
      startDays: -12,
      endDays: -9,
      requestedAt: dayHour(-14, 12),
      approvedAt: dayHour(-13, 12),
      readyAt: dayHour(-12, 10),
      collectedAt: dayHour(-12, 15),
      returnRequestedAt: dayHour(-9, 10),
      completedAt: dayHour(-9, 15),
    },
    {
      id: IDS.booking.completed2,
      listing: 'camera-tripod-stand',
      borrower: tanvir,
      status: 'COMPLETED',
      startDays: -20,
      endDays: -17,
      requestedAt: dayHour(-22, 12),
      approvedAt: dayHour(-21, 12),
      readyAt: dayHour(-20, 10),
      collectedAt: dayHour(-20, 15),
      returnRequestedAt: dayHour(-17, 10),
      completedAt: dayHour(-17, 15),
    },
    {
      id: IDS.booking.rejected,
      listing: 'badminton-racket-set',
      borrower: ayesha,
      status: 'REJECTED',
      startDays: 4,
      endDays: 6,
      requestedAt: dayHour(2, 12),
      rejectedAt: dayHour(3, 12),
    },
    {
      id: IDS.booking.cancelled,
      listing: 'english-grammar-workbook-set',
      borrower: tanvir,
      status: 'CANCELLED',
      startDays: 5,
      endDays: 8,
      requestedAt: dayHour(3, 12),
      cancelledAt: dayHour(4, 12),
    },
    {
      id: IDS.booking.expired,
      listing: 'soldering-iron-kit',
      borrower: nusrat,
      status: 'EXPIRED',
      startDays: -10,
      endDays: -8,
      requestedAt: dayHour(-12, 12),
      expiredAt: dayHour(-10, 12),
    },
    {
      id: IDS.booking.disputed,
      listing: 'portable-bluetooth-speaker',
      borrower: nusrat,
      status: 'DISPUTED',
      startDays: -3,
      endDays: 1,
      requestedAt: dayHour(-5, 12),
      approvedAt: dayHour(-4, 12),
      readyAt: dayHour(-3, 10),
      collectedAt: dayHour(-3, 15),
      disputedAt: dayHour(-2, 12),
    },
  ];
  const bookingById = new Map(bookings.map((b) => [b.id, b]));
  const timeline = (id: string): BookingSeed => {
    const booking = bookingById.get(id);
    if (booking === undefined) throw new Error(`missing booking ${id}`);
    return booking;
  };
  /** A timeline date that must be set for this booking's state. */
  const when = (value: Date | undefined, label: string): Date => {
    if (value === undefined) throw new Error(`seed timeline is missing ${label}`);
    return value;
  };
  for (const booking of bookings) {
    const ownerId = listingOwnerId(booking.listing);
    await prisma.booking.upsert({
      where: { id: booking.id },
      update: {
        listingId: listingId(booking.listing),
        ownerId,
        borrowerId: booking.borrower,
        status: booking.status,
        startAt: daysFromNow(booking.startDays),
        endAt: daysFromNow(booking.endDays),
        createdAt: booking.requestedAt,
        approvedAt: booking.approvedAt ?? null,
        cancelledAt: booking.cancelledAt ?? null,
        completedAt: booking.completedAt ?? null,
        returnedAt: booking.completedAt ?? null,
      },
      create: {
        id: booking.id,
        listingId: listingId(booking.listing),
        ownerId,
        borrowerId: booking.borrower,
        status: booking.status,
        startAt: daysFromNow(booking.startDays),
        endAt: daysFromNow(booking.endDays),
        requestMessage: 'Assalamu alaikum, I would like to borrow this. Thank you!',
        createdAt: booking.requestedAt,
        approvedAt: booking.approvedAt ?? null,
        cancelledAt: booking.cancelledAt ?? null,
        completedAt: booking.completedAt ?? null,
        returnedAt: booking.completedAt ?? null,
      },
    });
  }

  // ------------------------------------------------------------------
  // Booking event history, consistent with each booking's state.
  // Each transition is recorded exactly once, at the time it
  // happened; the completed bookings have a single
  // RETURN_REQUESTED -> COMPLETED event (type COMPLETED).
  // ------------------------------------------------------------------
  const events: BookingEvent[] = [];
  const event = (
    id: string,
    bookingId: string,
    actorId: string | null,
    eventType:
      | 'REQUESTED'
      | 'APPROVED'
      | 'REJECTED'
      | 'CANCELLED'
      | 'READY_FOR_PICKUP'
      | 'COLLECTED'
      | 'RETURN_REQUESTED'
      | 'COMPLETED'
      | 'DISPUTED'
      | 'EXPIRED',
    fromStatus: BookingSeed['status'] | null,
    toStatus: BookingSeed['status'] | null,
    createdAt: Date,
  ): void => {
    events.push({ id, bookingId, actorId, eventType, fromStatus, toStatus, createdAt, note: null });
  };
  const E = (n: number): string =>
    `33333333-3333-4333-8333-3333333333${String(n).padStart(2, '0')}`;
  const t = timeline;
  // PENDING: requested only.
  event(
    E(1),
    IDS.booking.pending,
    ayesha,
    'REQUESTED',
    null,
    'PENDING',
    t(IDS.booking.pending).requestedAt,
  );
  // APPROVED: requested -> approved.
  event(
    E(2),
    IDS.booking.approved,
    tanvir,
    'REQUESTED',
    null,
    'PENDING',
    t(IDS.booking.approved).requestedAt,
  );
  event(
    E(3),
    IDS.booking.approved,
    ayesha,
    'APPROVED',
    'PENDING',
    'APPROVED',
    when(t(IDS.booking.approved).approvedAt, 'approved.approvedAt'),
  );
  // READY_FOR_PICKUP: requested -> approved -> ready.
  event(
    E(4),
    IDS.booking.ready,
    nusrat,
    'REQUESTED',
    null,
    'PENDING',
    t(IDS.booking.ready).requestedAt,
  );
  event(
    E(5),
    IDS.booking.ready,
    tanvir,
    'APPROVED',
    'PENDING',
    'APPROVED',
    when(t(IDS.booking.ready).approvedAt, 'ready.approvedAt'),
  );
  event(
    E(6),
    IDS.booking.ready,
    tanvir,
    'READY_FOR_PICKUP',
    'APPROVED',
    'READY_FOR_PICKUP',
    when(t(IDS.booking.ready).readyAt, 'ready.readyAt'),
  );
  // ACTIVE: requested -> approved -> ready -> collected.
  event(
    E(7),
    IDS.booking.active,
    tanvir,
    'REQUESTED',
    null,
    'PENDING',
    t(IDS.booking.active).requestedAt,
  );
  event(
    E(8),
    IDS.booking.active,
    ayesha,
    'APPROVED',
    'PENDING',
    'APPROVED',
    when(t(IDS.booking.active).approvedAt, 'active.approvedAt'),
  );
  event(
    E(9),
    IDS.booking.active,
    ayesha,
    'READY_FOR_PICKUP',
    'APPROVED',
    'READY_FOR_PICKUP',
    when(t(IDS.booking.active).readyAt, 'active.readyAt'),
  );
  event(
    E(10),
    IDS.booking.active,
    tanvir,
    'COLLECTED',
    'READY_FOR_PICKUP',
    'ACTIVE',
    when(t(IDS.booking.active).collectedAt, 'active.collectedAt'),
  );
  // RETURN_REQUESTED: ... -> collected -> return requested.
  event(
    E(11),
    IDS.booking.returnRequested,
    ayesha,
    'REQUESTED',
    null,
    'PENDING',
    t(IDS.booking.returnRequested).requestedAt,
  );
  event(
    E(12),
    IDS.booking.returnRequested,
    nusrat,
    'APPROVED',
    'PENDING',
    'APPROVED',
    when(t(IDS.booking.returnRequested).approvedAt, 'returnRequested.approvedAt'),
  );
  event(
    E(13),
    IDS.booking.returnRequested,
    nusrat,
    'READY_FOR_PICKUP',
    'APPROVED',
    'READY_FOR_PICKUP',
    when(t(IDS.booking.returnRequested).readyAt, 'returnRequested.readyAt'),
  );
  event(
    E(14),
    IDS.booking.returnRequested,
    ayesha,
    'COLLECTED',
    'READY_FOR_PICKUP',
    'ACTIVE',
    when(t(IDS.booking.returnRequested).collectedAt, 'returnRequested.collectedAt'),
  );
  event(
    E(15),
    IDS.booking.returnRequested,
    ayesha,
    'RETURN_REQUESTED',
    'ACTIVE',
    'RETURN_REQUESTED',
    when(t(IDS.booking.returnRequested).returnRequestedAt, 'returnRequested.returnRequestedAt'),
  );
  // COMPLETED (calculator): full chain, one completion event.
  event(
    E(16),
    IDS.booking.completed1,
    nusrat,
    'REQUESTED',
    null,
    'PENDING',
    t(IDS.booking.completed1).requestedAt,
  );
  event(
    E(17),
    IDS.booking.completed1,
    ayesha,
    'APPROVED',
    'PENDING',
    'APPROVED',
    when(t(IDS.booking.completed1).approvedAt, 'completed1.approvedAt'),
  );
  event(
    E(18),
    IDS.booking.completed1,
    ayesha,
    'READY_FOR_PICKUP',
    'APPROVED',
    'READY_FOR_PICKUP',
    when(t(IDS.booking.completed1).readyAt, 'completed1.readyAt'),
  );
  event(
    E(19),
    IDS.booking.completed1,
    nusrat,
    'COLLECTED',
    'READY_FOR_PICKUP',
    'ACTIVE',
    when(t(IDS.booking.completed1).collectedAt, 'completed1.collectedAt'),
  );
  event(
    E(20),
    IDS.booking.completed1,
    nusrat,
    'RETURN_REQUESTED',
    'ACTIVE',
    'RETURN_REQUESTED',
    when(t(IDS.booking.completed1).returnRequestedAt, 'completed1.returnRequestedAt'),
  );
  event(
    E(21),
    IDS.booking.completed1,
    ayesha,
    'COMPLETED',
    'RETURN_REQUESTED',
    'COMPLETED',
    when(t(IDS.booking.completed1).completedAt, 'completed1.completedAt'),
  );
  // COMPLETED (tripod): full chain, one completion event.
  event(
    E(22),
    IDS.booking.completed2,
    tanvir,
    'REQUESTED',
    null,
    'PENDING',
    t(IDS.booking.completed2).requestedAt,
  );
  event(
    E(23),
    IDS.booking.completed2,
    nusrat,
    'APPROVED',
    'PENDING',
    'APPROVED',
    when(t(IDS.booking.completed2).approvedAt, 'completed2.approvedAt'),
  );
  event(
    E(24),
    IDS.booking.completed2,
    nusrat,
    'READY_FOR_PICKUP',
    'APPROVED',
    'READY_FOR_PICKUP',
    when(t(IDS.booking.completed2).readyAt, 'completed2.readyAt'),
  );
  event(
    E(25),
    IDS.booking.completed2,
    tanvir,
    'COLLECTED',
    'READY_FOR_PICKUP',
    'ACTIVE',
    when(t(IDS.booking.completed2).collectedAt, 'completed2.collectedAt'),
  );
  event(
    E(26),
    IDS.booking.completed2,
    tanvir,
    'RETURN_REQUESTED',
    'ACTIVE',
    'RETURN_REQUESTED',
    when(t(IDS.booking.completed2).returnRequestedAt, 'completed2.returnRequestedAt'),
  );
  event(
    E(27),
    IDS.booking.completed2,
    nusrat,
    'COMPLETED',
    'RETURN_REQUESTED',
    'COMPLETED',
    when(t(IDS.booking.completed2).completedAt, 'completed2.completedAt'),
  );
  // REJECTED / CANCELLED / EXPIRED.
  event(
    E(28),
    IDS.booking.rejected,
    ayesha,
    'REQUESTED',
    null,
    'PENDING',
    t(IDS.booking.rejected).requestedAt,
  );
  event(
    E(29),
    IDS.booking.rejected,
    tanvir,
    'REJECTED',
    'PENDING',
    'REJECTED',
    when(t(IDS.booking.rejected).rejectedAt, 'rejected.rejectedAt'),
  );
  event(
    E(30),
    IDS.booking.cancelled,
    tanvir,
    'REQUESTED',
    null,
    'PENDING',
    t(IDS.booking.cancelled).requestedAt,
  );
  event(
    E(31),
    IDS.booking.cancelled,
    tanvir,
    'CANCELLED',
    'PENDING',
    'CANCELLED',
    when(t(IDS.booking.cancelled).cancelledAt, 'cancelled.cancelledAt'),
  );
  event(
    E(32),
    IDS.booking.expired,
    nusrat,
    'REQUESTED',
    null,
    'PENDING',
    t(IDS.booking.expired).requestedAt,
  );
  event(
    E(33),
    IDS.booking.expired,
    null,
    'EXPIRED',
    'PENDING',
    'EXPIRED',
    when(t(IDS.booking.expired).expiredAt, 'expired.expiredAt'),
  );
  // DISPUTED: ... -> collected -> disputed.
  event(
    E(34),
    IDS.booking.disputed,
    nusrat,
    'REQUESTED',
    null,
    'PENDING',
    t(IDS.booking.disputed).requestedAt,
  );
  event(
    E(35),
    IDS.booking.disputed,
    ayesha,
    'APPROVED',
    'PENDING',
    'APPROVED',
    when(t(IDS.booking.disputed).approvedAt, 'disputed.approvedAt'),
  );
  event(
    E(36),
    IDS.booking.disputed,
    ayesha,
    'READY_FOR_PICKUP',
    'APPROVED',
    'READY_FOR_PICKUP',
    when(t(IDS.booking.disputed).readyAt, 'disputed.readyAt'),
  );
  event(
    E(37),
    IDS.booking.disputed,
    nusrat,
    'COLLECTED',
    'READY_FOR_PICKUP',
    'ACTIVE',
    when(t(IDS.booking.disputed).collectedAt, 'disputed.collectedAt'),
  );
  event(
    E(38),
    IDS.booking.disputed,
    nusrat,
    'DISPUTED',
    'ACTIVE',
    'DISPUTED',
    when(t(IDS.booking.disputed).disputedAt, 'disputed.disputedAt'),
  );

  // The first demo used 40 IDs. Keep its surviving IDs stable and
  // remove only its two redundant RETURN_CONFIRMED demo transitions.
  // Fresh databases and databases seeded with 38 IDs keep that layout.
  const legacy = events
    .flatMap((row) =>
      row.eventType === 'COMPLETED'
        ? [{ ...row, eventType: 'RETURN_CONFIRMED' as const }, row]
        : [row],
    )
    .map((row, index) => ({ ...row, id: E(index + 1) }));

  await prisma.$transaction(
    async (tx) => {
      const existing = await tx.bookingEvent.findMany({
        where: { id: { in: legacy.map((row) => row.id) } },
      });
      const matches = (layout: BookingEvent[]): boolean =>
        existing.every((row) => {
          const expected = layout.find((candidate) => candidate.id === row.id);
          return (
            expected !== undefined &&
            row.note === null &&
            row.bookingId === expected.bookingId &&
            row.actorId === expected.actorId &&
            row.eventType === expected.eventType &&
            row.fromStatus === expected.fromStatus &&
            row.toStatus === expected.toStatus
          );
        });
      const layout = matches(events) ? events : legacy;
      if (!matches(layout)) {
        throw new Error('Refusing to change unrecognized booking event data in demo IDs.');
      }
      const ids = new Set(existing.map((row) => row.id));
      for (const row of layout) {
        const where = { id: row.id };
        if (row.eventType === 'RETURN_CONFIRMED') {
          if (ids.has(row.id)) await tx.bookingEvent.delete({ where });
        } else if (ids.has(row.id)) {
          await tx.bookingEvent.update({ where, data: { createdAt: row.createdAt } });
        } else {
          await tx.bookingEvent.create({ data: row });
        }
      }
    },
    { isolationLevel: 'Serializable' },
  );

  // ------------------------------------------------------------------
  // Handovers and return records (one per booking, where the state
  // has reached that step). Timestamps follow the same timeline.
  // ------------------------------------------------------------------
  const handover = async (
    bookingId: string,
    ownerConfirmedAt: Date | null,
    borrowerConfirmedAt: Date | null,
  ): Promise<void> => {
    await prisma.handover.upsert({
      where: { bookingId },
      update: { ownerConfirmedAt, borrowerConfirmedAt },
      create: {
        bookingId,
        ownerConfirmedAt,
        borrowerConfirmedAt,
        conditionNotes: 'Item checked together at handover.',
      },
    });
  };
  await handover(IDS.booking.ready, when(t(IDS.booking.ready).readyAt, 'ready.readyAt'), null);
  await handover(
    IDS.booking.active,
    when(t(IDS.booking.active).collectedAt, 'active.collectedAt'),
    when(t(IDS.booking.active).collectedAt, 'active.collectedAt'),
  );
  await handover(
    IDS.booking.returnRequested,
    when(t(IDS.booking.returnRequested).collectedAt, 'returnRequested.collectedAt'),
    when(t(IDS.booking.returnRequested).collectedAt, 'returnRequested.collectedAt'),
  );
  await handover(
    IDS.booking.completed1,
    when(t(IDS.booking.completed1).collectedAt, 'completed1.collectedAt'),
    when(t(IDS.booking.completed1).collectedAt, 'completed1.collectedAt'),
  );
  await handover(
    IDS.booking.completed2,
    when(t(IDS.booking.completed2).collectedAt, 'completed2.collectedAt'),
    when(t(IDS.booking.completed2).collectedAt, 'completed2.collectedAt'),
  );
  await handover(
    IDS.booking.disputed,
    when(t(IDS.booking.disputed).collectedAt, 'disputed.collectedAt'),
    when(t(IDS.booking.disputed).collectedAt, 'disputed.collectedAt'),
  );

  const returnRecord = async (
    bookingId: string,
    borrowerRequestedAt: Date | null,
    ownerConfirmedAt: Date | null,
  ): Promise<void> => {
    await prisma.returnRecord.upsert({
      where: { bookingId },
      update: { borrowerRequestedAt, ownerConfirmedAt },
      create: {
        bookingId,
        borrowerRequestedAt,
        ownerConfirmedAt,
        conditionNotes: 'Returned in the same condition as borrowed.',
      },
    });
  };
  await returnRecord(
    IDS.booking.returnRequested,
    when(t(IDS.booking.returnRequested).returnRequestedAt, 'returnRequested.returnRequestedAt'),
    null,
  );
  await returnRecord(
    IDS.booking.completed1,
    when(t(IDS.booking.completed1).returnRequestedAt, 'completed1.returnRequestedAt'),
    when(t(IDS.booking.completed1).completedAt, 'completed1.completedAt'),
  );
  await returnRecord(
    IDS.booking.completed2,
    when(t(IDS.booking.completed2).returnRequestedAt, 'completed2.returnRequestedAt'),
    when(t(IDS.booking.completed2).completedAt, 'completed2.completedAt'),
  );

  // ------------------------------------------------------------------
  // Conversations and messages for the bookings that reached pickup.
  // ------------------------------------------------------------------
  const conversation = async (
    bookingId: string,
    conversationAt: Date,
    messages: { id: string; sender: string; body: string; createdAt: Date }[],
  ): Promise<void> => {
    const row = await prisma.conversation.upsert({
      where: { bookingId },
      update: {},
      create: { bookingId, createdAt: conversationAt, updatedAt: conversationAt },
    });
    for (const message of messages) {
      await prisma.message.upsert({
        where: { id: message.id },
        update: {},
        create: {
          id: message.id,
          conversationId: row.id,
          senderId: message.sender,
          body: message.body,
          createdAt: message.createdAt,
        },
      });
    }
  };
  await conversation(IDS.booking.completed1, dayHour(-13, 15), [
    {
      id: '44444444-4444-4444-8444-444444444401',
      sender: nusrat,
      body: 'Assalamu alaikum! I can pick up the calculator tomorrow at noon. Is Dhanmondi okay?',
      createdAt: dayHour(-13, 12),
    },
    {
      id: '44444444-4444-4444-8444-444444444402',
      sender: ayesha,
      body: 'Walaikum assalam, yes — noon at the Dhanmondi pickup point works for me.',
      createdAt: dayHour(-13, 15),
    },
  ]);
  await conversation(IDS.booking.completed2, dayHour(-21, 18), [
    {
      id: '44444444-4444-4444-8444-444444444403',
      sender: tanvir,
      body: 'Hi Nusrat, the tripod is ready. Can I collect it on Friday?',
      createdAt: dayHour(-21, 12),
    },
    {
      id: '44444444-4444-4444-8444-444444444404',
      sender: nusrat,
      body: 'Sure! Friday morning is fine. Bring your student ID, please.',
      createdAt: dayHour(-21, 15),
    },
    {
      id: '44444444-4444-4444-8444-444444444405',
      sender: tanvir,
      body: 'Thank you, see you Friday!',
      createdAt: dayHour(-21, 18),
    },
  ]);

  // ------------------------------------------------------------------
  // Reviews: one per reviewer per completed booking (blueprint §5.7).
  // ------------------------------------------------------------------
  const review = async (
    bookingId: string,
    reviewerId: string,
    revieweeId: string,
    rating: number,
    comment: string,
    createdAt: Date,
  ): Promise<void> => {
    await prisma.review.upsert({
      where: { reviewerId_bookingId: { reviewerId, bookingId } },
      update: { rating, comment, status: 'APPROVED' },
      create: { bookingId, reviewerId, revieweeId, rating, comment, status: 'APPROVED', createdAt },
    });
  };
  await review(
    IDS.booking.completed1,
    nusrat,
    ayesha,
    5,
    'Calculator was exactly as described and Ayesha was very helpful. Highly recommended lender!',
    dayHour(-8, 15),
  );
  await review(
    IDS.booking.completed1,
    ayesha,
    nusrat,
    4,
    'Nusrat returned the calculator on time and in great condition.',
    dayHour(-8, 15),
  );
  await review(
    IDS.booking.completed2,
    tanvir,
    nusrat,
    5,
    'Tripod was sturdy and clean. Smooth handover, thank you!',
    dayHour(-16, 15),
  );
  await review(
    IDS.booking.completed2,
    nusrat,
    tanvir,
    5,
    'Great borrower — returned everything on time and packed carefully.',
    dayHour(-16, 15),
  );

  // ------------------------------------------------------------------
  // Notifications for the key transitions.
  // ------------------------------------------------------------------
  const notification = async (
    id: string,
    userId: string,
    type: 'BOOKING_REQUESTED' | 'BOOKING_APPROVED' | 'BOOKING_COMPLETED' | 'DISPUTE_UPDATED',
    title: string,
    body: string,
    targetId: string,
    createdAt: Date,
  ): Promise<void> => {
    await prisma.notification.upsert({
      where: { id },
      update: {},
      create: { id, userId, type, title, body, targetType: 'BOOKING', targetId, createdAt },
    });
  };
  await notification(
    '55555555-5555-4555-8555-555555555501',
    tanvir,
    'BOOKING_REQUESTED',
    'New booking request',
    'Ayesha Rahman requested your Cordless Power Drill 20V.',
    IDS.booking.pending,
    dayHour(1, 12),
  );
  await notification(
    '55555555-5555-4555-8555-555555555502',
    tanvir,
    'BOOKING_APPROVED',
    'Booking approved',
    'Ayesha Rahman approved your request for the Canon EOS 2000D DSLR Camera.',
    IDS.booking.approved,
    dayHour(6, 12),
  );
  await notification(
    '55555555-5555-4555-8555-555555555503',
    nusrat,
    'BOOKING_COMPLETED',
    'Booking completed',
    'Your borrowing of the Scientific Calculator fx-991ES is complete. Please leave a review!',
    IDS.booking.completed1,
    dayHour(-9, 15),
  );
  await notification(
    '55555555-5555-4555-8555-555555555504',
    ayesha,
    'DISPUTE_UPDATED',
    'A dispute was opened',
    'Nusrat Jahan opened a dispute on the Portable Bluetooth Speaker booking.',
    IDS.booking.disputed,
    dayHour(-2, 12),
  );

  // ------------------------------------------------------------------
  // One open dispute, one report with evidence, one audit entry.
  // The evidence attachment points at the REPORT (TargetType
  // REPORT), not at the listing. Its metadata is read from the
  // actual file, so size and type can never drift from the asset.
  // ------------------------------------------------------------------
  await prisma.dispute.upsert({
    where: { id: '66666666-6666-4666-8666-666666666601' },
    update: {},
    create: {
      id: '66666666-6666-4666-8666-666666666601',
      bookingId: IDS.booking.disputed,
      openedById: nusrat,
      reason: 'Item arrived with a cracked casing',
      description:
        'The speaker has a visible crack on the side that was not in the listing photos. I would like the owner to check it.',
      status: 'OPEN',
      createdAt: dayHour(-2, 12),
    },
  });

  await prisma.report.upsert({
    where: { id: '77777777-7777-4777-8777-777777777701' },
    update: {},
    create: {
      id: '77777777-7777-4777-8777-777777777701',
      reporterId: ayesha,
      targetType: 'LISTING',
      targetId: listingId('soldering-iron-kit'),
      reason: 'INACCURATE_LISTING',
      description: 'The description says the iron is 60W, but the label on the device says 30W.',
      status: 'OPEN',
      createdAt: dayHour(-2, 12),
    },
  });

  const evidencePath = join(__dirname, 'seed-assets', 'report-evidence.svg');
  const evidenceBytes = readFileSync(evidencePath);
  if (!evidenceBytes.toString('utf8').trimStart().startsWith('<svg')) {
    throw new Error(`Refusing to seed: ${evidencePath} is not an SVG file.`);
  }
  await prisma.attachment.upsert({
    where: { id: '88888888-8888-4888-8888-888888888801' },
    update: {
      targetType: 'REPORT',
      targetId: '77777777-7777-4777-8777-777777777701',
      storageKey: 'seed-assets/report-evidence.svg',
      mimeType: 'image/svg+xml',
      sizeBytes: statSync(evidencePath).size,
    },
    create: {
      id: '88888888-8888-4888-8888-888888888801',
      uploaderId: ayesha,
      targetType: 'REPORT',
      targetId: '77777777-7777-4777-8777-777777777701',
      storageKey: 'seed-assets/report-evidence.svg',
      mimeType: 'image/svg+xml',
      sizeBytes: statSync(evidencePath).size,
      createdAt: dayHour(-2, 12),
    },
  });

  await prisma.auditLog.upsert({
    where: { id: '99999999-9999-4999-8999-999999999901' },
    update: {},
    create: {
      id: '99999999-9999-4999-8999-999999999901',
      actorId: ayesha,
      action: 'LISTING_CREATED',
      targetType: 'LISTING',
      targetId: listingId('introductory-physics-textbook'),
      metadataJson: { title: 'Introductory Physics Textbook' },
      createdAt: daysFromNow(-30),
    },
  });

  const counts = {
    users: await prisma.user.count(),
    categories: await prisma.category.count(),
    listings: await prisma.listing.count(),
    bookings: await prisma.booking.count(),
    bookingEvents: await prisma.bookingEvent.count(),
    reviews: await prisma.review.count(),
  };
  console.log('Seed complete (idempotent):', JSON.stringify(counts));
}

if (require.main === module) {
  seed()
    .catch((error: unknown) => {
      console.error('Seed failed:', error);
      process.exitCode = 1;
    })
    .finally(() => {
      void prisma.$disconnect();
    });
}
