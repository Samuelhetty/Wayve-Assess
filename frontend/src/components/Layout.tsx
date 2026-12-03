import { NavLink, Outlet } from 'react-router-dom';
import { useSession } from '../session';

export function Layout() {
  const { session, signOut } = useSession();
  return (
    <>
      <header>
        <div className="bar">
          <span className="brand">Wayvepay</span>
          <nav aria-label="Main">
            <NavLink to="/" end>
              Home
            </NavLink>
            <NavLink to="/transfer">Transfer</NavLink>
            <NavLink to="/transactions" end>
              History
            </NavLink>
          </nav>
          <span className="who">
            <span>{session?.user.name}</span>
            <button type="button" className="link" onClick={signOut}>
              Sign out
            </button>
          </span>
        </div>
      </header>
      <main>
        <Outlet />
      </main>
    </>
  );
}
