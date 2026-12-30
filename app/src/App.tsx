import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './lib/auth';
import { SocketProvider } from './lib/socket';
import { ClockProvider } from './lib/clock';
import { AppLayout } from './components/Layout';
import { RequireAuth, RequireRole } from './components/RouteGuards';
import { Login } from './pages/Login';
import { Auctions } from './pages/Auctions';
import { AuctionRoom } from './pages/AuctionRoom';
import { SellerListings } from './pages/SellerListings';
import { SellerNew } from './pages/SellerNew';
import { BidderAuctions } from './pages/BidderAuctions';
import { AdminFraud } from './pages/AdminFraud';
import { Wallet } from './pages/Wallet';

/**
 * The whole SPA (P4.1): a thin React Router app. Providers connect auth (JWT), the shared Socket.IO
 * connection and the clock sync; routes are guarded by role to mirror the server (§8).
 */
export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <SocketProvider>
          <ClockProvider>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route element={<RequireAuth />}>
                <Route element={<AppLayout />}>
                  <Route path="/auctions" element={<Auctions />} />
                  <Route path="/auctions/:id" element={<AuctionRoom />} />
                  <Route element={<RequireRole roles={['BIDDER']} />}>
                    <Route path="/wallet" element={<Wallet />} />
                    <Route path="/bidder/auctions" element={<BidderAuctions />} />
                  </Route>
                  <Route element={<RequireRole roles={['SELLER', 'ADMIN']} />}>
                    <Route path="/seller/listings" element={<SellerListings />} />
                    <Route path="/seller/new" element={<SellerNew />} />
                  </Route>
                  <Route element={<RequireRole roles={['ADMIN']} />}>
                    <Route path="/admin/fraud" element={<AdminFraud />} />
                  </Route>
                </Route>
              </Route>
              <Route path="/" element={<Navigate to="/auctions" replace />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </ClockProvider>
        </SocketProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

function NotFound() {
  return (
    <section className="panel">
      <h1>Page not found</h1>
      <Link to="/auctions">Back to auctions</Link>
    </section>
  );
}
