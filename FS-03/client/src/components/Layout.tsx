import { useState } from "react";
import { Link, NavLink, Outlet } from "react-router";
import type { Role } from "../api/types";
import { useAuth } from "../auth/context";
import { Button, cx, errorMessage } from "./ui";

const navByRole: Record<Role | "GUEST", { to: string; label: string }[]> = {
  GUEST: [{ to: "/", label: "Courses" }],
  STUDENT: [
    { to: "/", label: "Courses" },
    { to: "/my-learning", label: "My learning" },
  ],
  INSTRUCTOR: [
    { to: "/", label: "Courses" },
    { to: "/teach", label: "Teach" },
    { to: "/teach/revenue", label: "Revenue" },
  ],
  ADMIN: [
    { to: "/", label: "Courses" },
    { to: "/admin/review", label: "Review queue" },
    { to: "/admin/courses", label: "Courses admin" },
    { to: "/admin/revenue", label: "Platform revenue" },
    { to: "/admin/payouts", label: "Payouts" },
  ],
};

const roleLabel: Record<Role, string> = { STUDENT: "Student", INSTRUCTOR: "Instructor", ADMIN: "Admin" };

export function Layout() {
  const { user, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const links = navByRole[user?.role ?? "GUEST"];

  async function handleLogout() {
    setLogoutError(null);
    try {
      await logout();
    } catch (err) {
      setLogoutError(errorMessage(err));
    }
  }

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    cx("rounded-md px-3 py-2 text-sm font-medium", isActive ? "bg-indigo-50 text-indigo-700" : "text-slate-700 hover:bg-slate-100");

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
          <Link to="/" className="text-lg font-semibold text-indigo-700">
            FS-03 Learn
          </Link>
          <nav aria-label="Main" className="hidden gap-1 md:flex">
            {links.map((l) => (
              <NavLink key={l.to} to={l.to} end={l.to === "/"} className={linkClass}>
                {l.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto hidden items-center gap-3 md:flex">
            {user ? (
              <>
                <span className="text-sm text-slate-600">
                  {user.name} <span className="text-slate-400">· {roleLabel[user.role]}</span>
                </span>
                <Button variant="secondary" onClick={handleLogout}>
                  Log out
                </Button>
              </>
            ) : (
              <>
                <Link to="/login" className="text-sm font-medium text-slate-700 hover:text-indigo-700">
                  Log in
                </Link>
                <Link to="/register" className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700">
                  Sign up
                </Link>
              </>
            )}
          </div>
          <button
            type="button"
            className="ml-auto rounded-md p-2 text-slate-700 hover:bg-slate-100 md:hidden"
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <span className="sr-only">Menu</span>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
        </div>
        {menuOpen && (
          <div id="mobile-menu" className="border-t border-slate-200 px-4 py-3 md:hidden" onClick={() => setMenuOpen(false)}>
            <nav aria-label="Mobile" className="flex flex-col gap-1">
              {links.map((l) => (
                <NavLink key={l.to} to={l.to} end={l.to === "/"} className={linkClass}>
                  {l.label}
                </NavLink>
              ))}
              {user ? (
                <button type="button" className="rounded-md px-3 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-100" onClick={handleLogout}>
                  Log out ({user.name})
                </button>
              ) : (
                <>
                  <NavLink to="/login" className={linkClass}>
                    Log in
                  </NavLink>
                  <NavLink to="/register" className={linkClass}>
                    Sign up
                  </NavLink>
                </>
              )}
            </nav>
          </div>
        )}
        {logoutError && <p className="bg-red-50 px-4 py-2 text-center text-sm text-red-700">Log out failed: {logoutError}</p>}
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
