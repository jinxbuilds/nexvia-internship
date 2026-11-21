import type { RouteObject } from "react-router";
import { AuthProvider } from "./auth/AuthProvider";
import { GuestOnly, RequireRole } from "./auth/guards";
import { CatalogPage } from "./catalog/CatalogPage";
import { CoursePage } from "./catalog/CoursePage";
import { Layout } from "./components/Layout";
import { NotFoundPage } from "./components/NotFoundPage";
import { DashboardPage } from "./learn/DashboardPage";
import { LoginPage } from "./pages/auth/LoginPage";
import { RegisterPage } from "./pages/auth/RegisterPage";
import { PlayerPage } from "./player/PlayerPage";

export const routes: RouteObject[] = [
  {
    element: (
      <AuthProvider>
        <Layout />
      </AuthProvider>
    ),
    children: [
      { index: true, element: <CatalogPage /> },
      { path: "courses/:slug", element: <CoursePage /> },
      {
        element: <GuestOnly />,
        children: [
          { path: "login", element: <LoginPage /> },
          { path: "register", element: <RegisterPage /> },
        ],
      },
      {
        element: <RequireRole roles={["STUDENT"]} />,
        children: [{ path: "my-learning", element: <DashboardPage /> }],
      },
      {
        // Students learn here; the course's instructor and admins preview.
        element: <RequireRole roles={["STUDENT", "INSTRUCTOR", "ADMIN"]} />,
        children: [
          { path: "learn/:courseId", element: <PlayerPage /> },
          { path: "learn/:courseId/:lessonId", element: <PlayerPage /> },
        ],
      },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];
