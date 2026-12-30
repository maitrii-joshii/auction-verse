import type { Role } from '@prisma/client';

/**
 * Seeded accounts (PD7): demo sellers, bidders and an admin, plus 200 bot users for the load test.
 * All accounts share SEED_PASSWORD (default below) so the demo is easy to follow; this is dev data.
 */

export const DEFAULT_SEED_PASSWORD = 'password123';
export const BOT_COUNT = 200;
export const EMAIL_DOMAIN = 'auctionverse.test';

export interface UserSeed {
  email: string;
  displayName: string;
  role: Role;
  signupIp: string;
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
  },
  {
    email: `bidder2@${EMAIL_DOMAIN}`,
    displayName: 'Bidder-2',
    role: 'BIDDER',
    signupIp: '10.0.2.2',
  },
  {
    email: `bidder3@${EMAIL_DOMAIN}`,
    displayName: 'Bidder-3',
    role: 'BIDDER',
    signupIp: '10.0.2.3',
  },
  // Reserved for the payment-fallback demo (P6): will get the declining test card.
  {
    email: `bidder4@${EMAIL_DOMAIN}`,
    displayName: 'Bidder-4',
    role: 'BIDDER',
    signupIp: '10.0.2.4',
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
    };
  });
}
