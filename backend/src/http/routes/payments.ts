import { Router } from 'express';
import { z } from 'zod';
import type { AuthMiddleware } from '../../auth/middleware';
import type { PaymentService } from '../../payments/service';
import { AppError } from '../errors';

const confirmSetupSchema = z.object({ setupIntentId: z.string().trim().min(3).max(200) });

function parseId(raw: unknown): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(404, 'NOT_FOUND', 'Offer not found');
  return id;
}

/**
 * Payments + offers (P6.1, P6.5, §6.1):
 *   GET  /wallet                     card status + the bidder's live offers
 *   POST /payments/setup-intent      start saving a card (Stripe SetupIntent)
 *   POST /payments/confirm-setup     store the payment method after Stripe Elements confirms
 *   POST /offers/:id/accept          accept an offer and charge the saved card
 *   POST /offers/:id/decline         decline an offer (moves to the next bidder)
 *
 * BIDDER only; an offer can be acted on only by the bidder it belongs to (EC-P6-09).
 */
export function createPaymentsRouter(deps: {
  auth: AuthMiddleware;
  service: PaymentService;
}): Router {
  const router = Router();
  const bidder = [deps.auth.requireAuth, deps.auth.requireRole('BIDDER')];

  router.get('/wallet', ...bidder, async (req, res) => {
    res.json(await deps.service.getWallet(req.user!.id));
  });

  router.post('/payments/setup-intent', ...bidder, async (req, res) => {
    res.json(await deps.service.startSetup(req.user!.id));
  });

  router.post('/payments/confirm-setup', ...bidder, async (req, res) => {
    const { setupIntentId } = confirmSetupSchema.parse(req.body ?? {});
    res.json(await deps.service.confirmSetup(req.user!.id, setupIntentId));
  });

  router.post('/offers/:id/accept', ...bidder, async (req, res) => {
    res.json(await deps.service.acceptOffer(req.user!.id, parseId(req.params.id)));
  });

  router.post('/offers/:id/decline', ...bidder, async (req, res) => {
    res.json(await deps.service.declineOffer(req.user!.id, parseId(req.params.id)));
  });

  return router;
}
