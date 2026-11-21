import { Navigate, Outlet, useLocation, useSearchParams } from "react-router";
import type { Role } from "../api/types";
import { ErrorState, PageSpinner } from "../components/ui";
import { homeFor, useAuth } from "./context";
import { safeNext } from "./safeNext";

/** Signed-in users with one of `roles` only; others go to login or their own home page. */
export function RequireRole({ roles }: { roles: Role[] }) {
  const { user, loading, error } = useAuth();
  const location = useLocation();
  if (loading) return <PageSpinner />;
  if (error) return <ErrorState error={error} />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (!roles.includes(user.role)) return <Navigate to={homeFor(user)} replace />;
  return <Outlet />;
}

/**
 * Login / register pages: signed-in users are sent on, to `?next=` when present
 * (the same target the login form uses, so the two never race) or their home page.
 */
export function GuestOnly() {
  const { user, loading } = useAuth();
  const [params] = useSearchParams();
  if (loading) return <PageSpinner />;
  if (user) return <Navigate to={safeNext(params.get("next")) ?? homeFor(user)} replace />;
  return <Outlet />;
}
