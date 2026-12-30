import { Outlet } from 'react-router-dom';
import { Nav } from './Nav';
import { ClockOverlay } from './ClockOverlay';

/** Authenticated shell: top bar, page content and the always-available clock debug overlay. */
export function AppLayout() {
  return (
    <div className="app">
      <Nav />
      <main className="content">
        <Outlet />
      </main>
      <ClockOverlay />
    </div>
  );
}
