import type { Role } from '@prisma/client';

/**
 * Seeded accounts (PD7): demo sellers, bidders and an admin, plus 200 bot users for the load test.
 * All accounts share SEED_PASSWORD (default below) so the demo is easy to follow; this is dev data.
 */

export const DEFAULT_SEED_PASSWORD = 'password123';
export const BOT_COUNT = 200;
export const EMAIL_DOMAIN = 'auctionverse.test';

/**
 * Stripe test payment methods (P6.2, §7.8). `pm_card_visa` always succeeds; the demo bidder with the
 * declining card demonstrates the next-highest-bidder fallback. Stripe customers are created only
 * when a charge is needed, so seeding 200 bot users never touches Stripe.
 */
export const TEST_CARD_OK = 'pm_card_visa';
export const TEST_CARD_DECLINED = 'pm_card_chargeCustomerFail';

export interface UserSeed {
  email: string;
  displayName: string;
  role: Role;
  signupIp: string;
  /** A Stripe test payment method id; null/undefined means the bidder has no card yet. */
  paymentMethodId?: string;
}

export const DEMO_USERS: UserSeed[] = [
  {
    email: `seller1@${EMAIL_DOMAIN}`,
    displayName: 'Seller-1',
    role: 'SELLER',
    signupIp: '10.0.1.1',
  },
  {
    email: `seller2@${EMAIL_DOMAIN}`,
    displayName: 'Seller-2',
    role: 'SELLER',
    signupIp: '10.0.1.2',
  },
  {
    email: `bidder1@${EMAIL_DOMAIN}`,
    displayName: 'Bidder-1',
    role: 'BIDDER',
    signupIp: '10.0.2.1',
    paymentMethodId: TEST_CARD_OK,
  },
  {
    email: `bidder2@${EMAIL_DOMAIN}`,
    displayName: 'Bidder-2',
    role: 'BIDDER',
    signupIp: '10.0.2.2',
    paymentMethodId: TEST_CARD_OK,
  },
  {
    email: `bidder3@${EMAIL_DOMAIN}`,
    displayName: 'Bidder-3',
    role: 'BIDDER',
    signupIp: '10.0.2.3',
    paymentMethodId: TEST_CARD_OK,
  },
  // Reserved for the payment-fallback demo (P6): gets the always-declining test card.
  {
    email: `bidder4@${EMAIL_DOMAIN}`,
    displayName: 'Bidder-4',
    role: 'BIDDER',
    signupIp: '10.0.2.4',
    paymentMethodId: TEST_CARD_DECLINED,
  },
  { email: `admin@${EMAIL_DOMAIN}`, displayName: 'Admin', role: 'ADMIN', signupIp: '10.0.3.1' },
];

export function botEmail(n: number): string {
  return `bot${String(n).padStart(3, '0')}@${EMAIL_DOMAIN}`;
}

export function generateBotUsers(count: number = BOT_COUNT): UserSeed[] {
  return Array.from({ length: count }, (_, i) => {
    const n = i + 1;
    return {
      email: botEmail(n),
      displayName: `Bot-${String(n).padStart(3, '0')}`,
      role: 'BIDDER' as const,
      // Unique, deterministic IPs in 10.1.0.0/16 so bots never look "linked" to each other or to sellers.
      signupIp: `10.1.${Math.floor(n / 250)}.${(n % 250) + 1}`,
      paymentMethodId: TEST_CARD_OK,
    };
  });
}
