import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { Config } from '../../config';
import type { AuthMiddleware } from '../../auth/middleware';
import { AppError } from '../errors';
import { RateLimiter } from '../../engine/rateLimit';
import { GroqClient } from '../../ai/groq';
import {
  buildFallbackDraft,
  buildVisionMessages,
  parseListingDraft,
  type ListingDraft,
} from '../../ai/listing';
import { findComparables, suggestStartingPrice } from '../../ai/comparables';
import { listingUpload, mapUploadError, saveUploads } from '../../ai/uploads';

const draftRequestSchema = z.object({
  hint: z.string().trim().max(2000).optional().default(''),
});

/** AI draft requests are rate limited per user (§10); this is not a correctness mechanism. */
const DRAFT_RATE_LIMIT = 5;
const DRAFT_RATE_WINDOW_MS = 60_000;

/**
 * POST /api/listings/draft (P5.2 – P5.3):
 *   multipart photos (0–4) + optional `hint`
 *   → validated uploads stored with random names
 *   → Groq vision draft (or text-hint fallback without a key / on error / invalid answer)
 *   → comparables (same category, trigram order) and a median-based starting price.
 * The LLM never sets the price and can only return a seeded category (EC-P5-03, EC-P5-05).
 */
export function createListingsRouter(deps: {
  prisma: PrismaClient;
  auth: AuthMiddleware;
  config: Config;
}): Router {
  const { prisma, auth, config } = deps;
  const router = Router();
  const groq = new GroqClient({
    apiKey: config.ai.groqApiKey,
    baseUrl: config.ai.groqBaseUrl,
    timeoutMs: config.ai.timeoutMs,
  });
  const limiter = new RateLimiter(DRAFT_RATE_LIMIT, DRAFT_RATE_WINDOW_MS);
  setInterval(() => limiter.sweep(), DRAFT_RATE_WINDOW_MS).unref();

  router.post(
    '/listings/draft',
    auth.requireAuth,
    auth.requireRole('SELLER', 'ADMIN'),
    (req, res, next) => {
      listingUpload(req, res, (err: unknown) => (err ? next(mapUploadError(err)) : next()));
    },
    async (req, res) => {
      const user = req.user!;
      if (!limiter.allow(user.id)) {
        throw new AppError(
          429,
          'RATE_LIMITED',
          'Too many AI draft requests. Please wait a minute.',
        );
      }

      const { hint } = draftRequestSchema.parse(req.body ?? {});
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0 && hint === '') {
        throw new AppError(400, 'EMPTY_REQUEST', 'Add at least one photo or a text hint');
      }

      // Validates type/size/content and writes only after every check passed (EC-P5-04).
      const imageUrls = await saveUploads(files, config.uploadDir);

      let draft: ListingDraft | null = null;
      let source: 'AI' | 'FALLBACK' = 'FALLBACK';
      if (groq.available && files.length > 0) {
        const dataUrls = files.map(
          (f) => `data:${f.mimetype};base64,${f.buffer.toString('base64')}`,
        );
        const raw = await groq.complete(
          config.ai.visionModel,
          buildVisionMessages(hint, dataUrls),
          { json: true, timeoutMs: config.ai.timeoutMs },
        );
        const parsed = parseListingDraft(raw);
        if (parsed.ok) {
          draft = parsed.draft;
          source = 'AI';
        }
      }
      if (!draft) draft = buildFallbackDraft(hint, files.length);

      const query = `${draft.title} ${hint}`.trim();
      const comparables = await findComparables(
        prisma,
        draft.category,
        query,
        config.ai.comparablesK,
      );
      const suggestion = suggestStartingPrice(comparables);

      res.json({
        draft,
        imageUrls,
        suggestions: {
          source,
          startingPrice: suggestion.startingPrice,
          comparables: suggestion.comparables,
        },
      });
    },
  );

  return router;
}
