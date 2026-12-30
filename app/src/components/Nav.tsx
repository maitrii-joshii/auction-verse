import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';

/** Top bar with role-based links, the current user and logout (§8). */
export function Nav() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  if (!user) return null;
  const seller = user.role === 'SELLER' || user.role === 'ADMIN';
  const admin = user.role === 'ADMIN';
  const bidder = user.role === 'BIDDER';

  return (
    <header className="nav">
      <span className="brand">AuctionVerse</span>
      <nav className="nav-links">
        <NavLink to="/auctions">Auctions</NavLink>
        {bidder && <NavLink to="/bidder/auctions">My bids</NavLink>}
        {bidder && <NavLink to="/wallet">Wallet</NavLink>}
        {seller && <NavLink to="/seller/listings">My listings</NavLink>}
        {seller && <NavLink to="/seller/new">New listing</NavLink>}
        {admin && <NavLink to="/admin/fraud">Fraud</NavLink>}
      </nav>
      <div className="nav-user">
        <span className="muted">
          {user.displayName} · {user.role}
        </span>
        <button
          type="button"
          onClick={() => {
            logout();
            navigate('/login', { replace: true });
          }}
        >
          Log out
        </button>
      </div>
    </header>
  );
}
