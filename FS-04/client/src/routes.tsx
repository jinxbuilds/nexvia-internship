import { Link, Outlet, type RouteObject } from "react-router";
import { AuthProvider } from "./auth/AuthProvider";
import { GuestOnly, HomeRedirect, RequireAuth } from "./auth/guards";
import { AuditPage } from "./pages/AuditPage";
import { BillingPage } from "./pages/BillingPage";
import { LoginPage } from "./pages/auth/LoginPage";
import { RegisterPage } from "./pages/auth/RegisterPage";
import { BacklogPage } from "./pages/BacklogPage";
import { BoardPage } from "./pages/BoardPage";
import { MembersPage } from "./pages/MembersPage";
import { ProjectsPage } from "./pages/ProjectsPage";
import { ReportsPage } from "./pages/ReportsPage";
import { WebhooksPage } from "./pages/WebhooksPage";
import { WorkflowPage } from "./pages/WorkflowPage";
import { WorkspacesPage } from "./pages/WorkspacesPage";
import { WorkspaceLayout } from "./workspace/WorkspaceLayout";

function NotFound() {
  return (
    <div className="mx-auto max-w-md p-8 text-center">
      <h1 className="text-lg font-semibold">Page not found</h1>
      <Link to="/" className="mt-3 inline-block text-sm font-medium text-indigo-600 hover:underline">
        Back to the app
      </Link>
    </div>
  );
}

export const routes: RouteObject[] = [
  {
    element: (
      <AuthProvider>
        <Outlet />
      </AuthProvider>
    ),
    children: [
      {
        element: <GuestOnly />,
        children: [
          { path: "/login", element: <LoginPage /> },
          { path: "/register", element: <RegisterPage /> },
        ],
      },
      {
        element: <RequireAuth />,
        children: [
          { path: "/", element: <HomeRedirect /> },
          { path: "/workspaces", element: <WorkspacesPage /> },
          {
            path: "/w/:slug",
            element: <WorkspaceLayout />,
            children: [
              { index: true, element: <ProjectsPage /> },
              { path: "members", element: <MembersPage /> },
              { path: "audit", element: <AuditPage /> },
              { path: "reports", element: <ReportsPage /> },
              { path: "settings/webhooks", element: <WebhooksPage /> },
              { path: "settings/billing", element: <BillingPage /> },
              { path: "p/:projectId/board", element: <BoardPage /> },
              { path: "p/:projectId/backlog", element: <BacklogPage /> },
              { path: "p/:projectId/settings/workflow", element: <WorkflowPage /> },
            ],
          },
        ],
      },
      { path: "*", element: <NotFound /> },
    ],
  },
];
