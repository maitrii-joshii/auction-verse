import { Router } from 'express';
import type { AuthMiddleware } from '../../auth/middleware';
import type { AdminService } from '../../admin/adminService';
import { AppError } from '../errors';

function parseId(raw: unknown, what: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(404, 'NOT_FOUND', `${what} not found`);
  return id;
}

/**
 * Admin API (P5.9, §6.1). Every route is ADMIN only; a bidder or seller token gets 403
 * (EC-P5-20).
 *   GET  /admin/fraud-alerts
 *   POST /admin/bids/:id/cancel
 *   POST /admin/users/:id/suspend
 *   POST /admin/users/:id/reinstate
 *   POST /admin/fraud-alerts/:id/dismiss
 */
export function createAdminRouter(deps: { auth: AuthMiddleware; service: AdminService }): Router {
  const router = Router();
  const admin = [deps.auth.requireAuth, deps.auth.requireRole('ADMIN')];

  router.get('/admin/fraud-alerts', ...admin, async (_req, res) => {
    res.json({ alerts: await deps.service.listAlerts() });
  });

  router.post('/admin/bids/:id/cancel', ...admin, async (req, res) => {
    res.json(await deps.service.cancelBid(parseId(req.params.id, 'Bid')));
  });

  router.post('/admin/users/:id/suspend', ...admin, async (req, res) => {
    res.json(await deps.service.suspendUser(parseId(req.params.id, 'User')));
  });

  router.post('/admin/users/:id/reinstate', ...admin, async (req, res) => {
    res.json(await deps.service.reinstateUser(parseId(req.params.id, 'User')));
  });

  router.post('/admin/fraud-alerts/:id/dismiss', ...admin, async (req, res) => {
    res.json(await deps.service.dismissAlert(parseId(req.params.id, 'Fraud alert')));
  });

  return router;
}
