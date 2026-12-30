import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { generateSoldItems } from './catalog';
import { DEMO_AUCTIONS } from './demoAuctions';
import { DEFAULT_SEED_PASSWORD, DEMO_USERS, generateBotUsers, type UserSeed } from './users';

/**
 * Fixed-seed, idempotent seed (PD7, P0.4).
 *
 * - Deterministic: sold items come from a seeded PRNG, so two fresh databases get identical data
 *   (EC-P0-04).
 * - Safe to re-run: users match on email, sold items on (category, title), demo auctions on
 *   (seller, title). Nothing is duplicated and existing rows are left unchanged (EC-P0-03).
 * - IDs are assigned by the database (no explicit ids), so sequences stay correct.
 */

const BCRYPT_ROUNDS = 10;

async function seedUsers(prisma: PrismaClient, passwordHash: string): Promise<void> {
  const all: UserSeed[] = [...DEMO_USERS, ...generateBotUsers()];
  const result = await prisma.user.createMany({
    data: all.map((u) => ({
      email: u.email,
      displayName: u.displayName,
      role: u.role,
      signupIp: u.signupIp,
      passwordHash,
      paymentMethodId: u.paymentMethodId ?? null,
    })),
    skipDuplicates: true,
  });
  // Re-running the seed on an existing database refreshes the demo bidders' test cards so the P6
  // payment demo works without recreating the volume (EC-P0-03).
  for (const u of DEMO_USERS) {
    if (!u.paymentMethodId) continue;
    await prisma.user.updateMany({
      where: { email: u.email, paymentMethodId: null },
      data: { paymentMethodId: u.paymentMethodId },
    });
  }
  console.log(`users: ${result.count} inserted, ${all.length - result.count} already present`);
}

async function seedSoldItems(prisma: PrismaClient): Promise<void> {
  const existing = await prisma.soldItem.findMany({ select: { category: true, title: true } });
  const have = new Set(existing.map((e) => `${e.category}\u0000${e.title}`));
  const missing = generateSoldItems().filter((i) => !have.has(`${i.category}\u0000${i.title}`));

  if (missing.length > 0) {
    await prisma.soldItem.createMany({
      data: missing.map((i) => ({
        title: i.title,
        description: i.description,
        category: i.category,
        soldPrice: i.soldPrice,
        soldAt: i.soldAt,
      })),
    });
  }
  console.log(`sold_items: ${missing.length} inserted, ${existing.length} already present`);
}

async function seedDemoAuctions(prisma: PrismaClient): Promise<void> {
  let inserted = 0;
  for (const demo of DEMO_AUCTIONS) {
    const seller = await prisma.user.findUnique({ where: { email: demo.sellerEmail } });
    if (!seller) throw new Error(`Demo seller ${demo.sellerEmail} not found`);

    const existing = await prisma.auction.findFirst({
      where: { sellerId: seller.id, title: demo.title },
      select: { id: true },
    });
    if (existing) continue;

    await prisma.auction.create({
      data: {
        sellerId: seller.id,
        title: demo.title,
        description: demo.description,
        category: demo.category,
        imageUrls: [],
        startingPrice: demo.startingPrice,
        reservePrice: demo.reservePrice,
        durationSec: demo.durationSec,
        status: 'DRAFT',
      },
    });
    inserted++;
  }
  console.log(`auctions: ${inserted} inserted, ${DEMO_AUCTIONS.length - inserted} already present`);
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error('Seed failed: DATABASE_URL is not set');
    process.exit(1);
  }
  const password = process.env.SEED_PASSWORD?.trim() || DEFAULT_SEED_PASSWORD;

  const prisma = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    // One hash for every seeded account keeps the seed fast (200+ users).
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await seedUsers(prisma, passwordHash);
    await seedSoldItems(prisma);
    await seedDemoAuctions(prisma);
    console.log('seed complete');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
