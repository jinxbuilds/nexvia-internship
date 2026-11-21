import { Navigate, Outlet, useLocation, useSearchParams } from "react-router";
import { ErrorState, FullPageSpinner } from "../components/ui";
import { useAuth } from "./AuthProvider";

/** Routes that need a session. Unauthenticated users go to /login?next=<current path>. */
export function RequireAuth() {
  const { user, isLoading, error, refresh } = useAuth();
  const location = useLocation();

  if (isLoading) return <FullPageSpinner />;
  if (error) {
    return (
      <div className="mx-auto max-w-md p-8">
        <ErrorState error={error} onRetry={() => void refresh()} />
      </div>
    );
  }
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return <Outlet />;
}

/**
 * Login/register: signed-in users are sent on to `?next=` (or the app). This also
 * runs right after a successful sign-in, as soon as the new session is loaded.
 */
export function GuestOnly() {
  const { user, isLoading } = useAuth();
  const [params] = useSearchParams();
  if (isLoading) return <FullPageSpinner />;
  if (user) return <Navigate to={safeNext(params.get("next"))} replace />;
  return <Outlet />;
}

/** "/" → the user's first workspace, or the workspace list when they have none. */
export function HomeRedirect() {
  const { user } = useAuth();
  const first = user?.workspaces[0];
  return <Navigate to={first ? `/w/${first.slug}` : "/workspaces"} replace />;
}

/** Only allows same-site relative paths as redirect targets after login. */
export function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}
