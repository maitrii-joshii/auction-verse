import type { Role } from './types';

/** Landing page for a role after login (EV-P4-13). Guards allow these routes for the role. */
export function roleHome(role: Role): string {
  if (role === 'SELLER') return '/seller/listings';
  if (role === 'ADMIN') return '/admin/fraud';
  return '/auctions';
}
