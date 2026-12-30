import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import type { Role } from '../lib/types';

/**
 * Route guards mirror the server's role checks (P4.2, §8, EV-P4-08). The server enforces the same
 * rule on every request, so these only stop navigation early; they are not a security boundary.
 */

export function RequireAuth() {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <div className="loading">Loading…</div>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

export function RequireRole({ roles }: { roles: Role[] }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (!roles.includes(user.role)) return <Forbidden roles={roles} />;
  return <Outlet />;
}

function Forbidden({ roles }: { roles: Role[] }) {
  return (
    <section className="panel forbidden">
      <h2>Access denied</h2>
      <p>
        This page is for {roles.join(' / ')} accounts. Your account does not have the required role.
      </p>
      <Link to="/auctions">Back to auctions</Link>
    </section>
  );
}
