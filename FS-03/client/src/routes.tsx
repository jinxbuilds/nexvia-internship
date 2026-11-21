import type { RouteObject } from "react-router";
import { AuthProvider } from "./auth/AuthProvider";
import { GuestOnly } from "./auth/guards";
import { CatalogPage } from "./catalog/CatalogPage";
import { CoursePage } from "./catalog/CoursePage";
import { Layout } from "./components/Layout";
import { NotFoundPage } from "./components/NotFoundPage";
import { LoginPage } from "./pages/auth/LoginPage";
import { RegisterPage } from "./pages/auth/RegisterPage";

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
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];
