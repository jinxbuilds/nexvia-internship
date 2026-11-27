import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate, useParams } from "react-router";
import { ApiError } from "../api/client";
import { keys, workspaceApi } from "../api/endpoints";
import { useAuth } from "../auth/AuthProvider";
import { NotificationBell } from "../components/NotificationBell";
import { Button, ErrorState, FullPageSpinner } from "../components/ui";
import { WorkspaceContext, type WorkspaceContextValue } from "./WorkspaceContext";

function SidebarLink({ to, children, end = false }: { to: string; children: string; end?: boolean }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `block rounded-md px-3 py-2 text-sm font-medium ${isActive ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100"}`
      }
    >
      {children}
    </NavLink>
  );
}

export function UserMenu() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  return (
    <div className="flex items-center gap-2">
      <span className="hidden text-sm text-slate-600 sm:inline" title={user?.email}>
        {user?.name}
      </span>
      <Button
        variant="secondary"
        onClick={async () => {
          await logout();
          navigate("/login", { replace: true });
        }}
      >
        Log out
      </Button>
    </div>
  );
}

function WorkspaceSwitcher({ slug }: { slug: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  return (
    <select
      aria-label="Switch workspace"
      className="max-w-[12rem] rounded-md border border-slate-300 bg-white px-2 py-1 text-sm"
      value={slug}
      onChange={(e) => (e.target.value === "__all" ? navigate("/workspaces") : navigate(`/w/${e.target.value}`))}
    >
      {user?.workspaces.map((ws) => (
        <option key={ws.id} value={ws.slug}>
          {ws.name}
        </option>
      ))}
      <option value="__all">All workspaces…</option>
    </select>
  );
}

/** Loads the workspace from the URL slug, provides it to child routes and renders the app shell. */
export function WorkspaceLayout() {
  const { slug = "" } = useParams();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const query = useQuery({ queryKey: keys.workspace(slug), queryFn: () => workspaceApi.get(slug) });

  const ctx = useMemo<WorkspaceContextValue | null>(() => {
    if (!query.data) return null;
    const permissions = new Set(query.data.permissions);
    return { slug, workspace: query.data, can: (p) => permissions.has(p) };
  }, [query.data, slug]);

  if (query.isPending) return <FullPageSpinner />;
  if (query.error instanceof ApiError && query.error.status === 404) {
    return (
      <div className="mx-auto max-w-md p-8 text-center">
        <h1 className="text-lg font-semibold">Workspace not found</h1>
        <p className="mt-2 text-sm text-slate-600">It does not exist or you are not a member.</p>
        <Link to="/workspaces" className="mt-4 inline-block text-sm font-medium text-indigo-600 hover:underline">
          Go to your workspaces
        </Link>
      </div>
    );
  }
  if (query.error || !ctx) {
    return (
      <div className="mx-auto max-w-md p-8">
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );
  }

  const base = `/w/${slug}`;
  const projectMatch = location.pathname.match(/^\/w\/[^/]+\/p\/([^/]+)/);
  const nav = (
    <nav className="space-y-1" aria-label="Workspace" onClick={() => setMenuOpen(false)}>
      <SidebarLink to={base} end>
        Projects
      </SidebarLink>
      {projectMatch && (
        <div className="ml-3 space-y-1 border-l border-slate-200 pl-2">
          <SidebarLink to={`${base}/p/${projectMatch[1]}/board`}>Board</SidebarLink>
          <SidebarLink to={`${base}/p/${projectMatch[1]}/backlog`}>Backlog &amp; sprints</SidebarLink>
        </div>
      )}
      <SidebarLink to={`${base}/members`}>Members</SidebarLink>
      {ctx.can("report:read") && <SidebarLink to={`${base}/reports`}>Reports</SidebarLink>}
      {ctx.can("audit:read") && <SidebarLink to={`${base}/audit`}>Audit log</SidebarLink>}
      {ctx.can("webhook:manage") && <SidebarLink to={`${base}/settings/webhooks`}>Webhooks</SidebarLink>}
      {ctx.can("billing:read") && <SidebarLink to={`${base}/settings/billing`}>Billing</SidebarLink>}
    </nav>
  );

  return (
    <WorkspaceContext.Provider value={ctx}>
      <div className="min-h-screen">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Toggle navigation"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((o) => !o)}
            >
              ☰
            </button>
            <Link to={base} className="hidden text-sm font-semibold text-indigo-600 sm:inline">
              FS-04
            </Link>
            <WorkspaceSwitcher slug={slug} />
            <span className="hidden text-xs text-slate-500 md:inline">Your role: {ctx.workspace.role}</span>
          </div>
          <div className="flex items-center gap-2">
            <NotificationBell />
            <UserMenu />
          </div>
        </header>
        {menuOpen && <div className="border-b border-slate-200 bg-white p-3 lg:hidden">{nav}</div>}
        <div className="flex">
          <aside className="hidden w-56 shrink-0 border-r border-slate-200 bg-white p-3 lg:block lg:min-h-[calc(100vh-3.5rem)]">
            {nav}
          </aside>
          <main className="min-w-0 flex-1 p-4 sm:p-6">
            <Outlet />
          </main>
        </div>
      </div>
    </WorkspaceContext.Provider>
  );
}
