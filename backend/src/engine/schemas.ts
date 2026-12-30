import { z } from 'zod';
import { MAX_AMOUNT_CENTS } from '../domain';

/** zod schemas for every socket payload and REST body of the engine (§10). */

const amount = z.number().int().positive().max(MAX_AMOUNT_CENTS);
const auctionId = z.number().int().positive();
const clientBidId = z
  .string()
  .min(8)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);

export const roomJoinSchema = z.object({ auctionId });
export const roomLeaveSchema = z.object({ auctionId });
export const snapshotSchema = z.object({ auctionId });
export const bidPlaceSchema = z.object({ auctionId, amount, clientBidId });
export const maxBidSetSchema = z.object({ auctionId, maxAmount: amount, clientBidId });
export const timePingSchema = z.object({ t0: z.number().finite() });

const text = (max: number) => z.string().trim().min(1).max(max);

export const auctionCreateSchema = z.object({
  title: text(120),
  description: text(2000),
  category: text(60),
  imageUrls: z.array(z.string().max(300)).max(4).default([]),
  startingPrice: amount,
  reservePrice: amount.nullable().default(null),
  durationSec: z
    .number()
    .int()
    .positive()
    .max(7 * 24 * 3600)
    .optional(),
});

export const auctionUpdateSchema = z
  .object({
    title: text(120),
    description: text(2000),
    category: text(60),
    imageUrls: z.array(z.string().max(300)).max(4),
    startingPrice: amount,
    reservePrice: amount.nullable(),
    durationSec: z
      .number()
      .int()
      .positive()
      .max(7 * 24 * 3600),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'at least one field is required');

export const auctionScheduleSchema = z.object({
  /** ISO timestamp. Omitted = start now (plus a short lead time). */
  startsAt: z.string().datetime({ offset: true }).optional(),
  durationSec: z
    .number()
    .int()
    .positive()
    .max(7 * 24 * 3600)
    .optional(),
});

export const listQuerySchema = z.object({
  status: z.enum(['live', 'upcoming']).default('live'),
});

export const bidsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
