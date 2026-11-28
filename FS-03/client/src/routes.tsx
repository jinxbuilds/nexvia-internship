import type { RouteObject } from "react-router";
import { AdminCoursesPage } from "./admin/AdminCoursesPage";
import { AdminPayoutsPage } from "./admin/AdminPayoutsPage";
import { ReviewCoursePage } from "./admin/ReviewCoursePage";
import { ReviewQueuePage } from "./admin/ReviewQueuePage";
import { AuthProvider } from "./auth/AuthProvider";
import { GuestOnly, RequireRole } from "./auth/guards";
import { CatalogPage } from "./catalog/CatalogPage";
import { CoursePage } from "./catalog/CoursePage";
import { Layout } from "./components/Layout";
import { NotFoundPage } from "./components/NotFoundPage";
import { CourseBuilderPage } from "./instructor/CourseBuilderPage";
import { InstructorCoursesPage } from "./instructor/InstructorCoursesPage";
import { NewCoursePage } from "./instructor/NewCoursePage";
import { DashboardPage } from "./learn/DashboardPage";
import { VerifyPage } from "./learn/VerifyPage";
import { RevenuePage } from "./revenue/RevenuePage";
import { LoginPage } from "./pages/auth/LoginPage";
import { RegisterPage } from "./pages/auth/RegisterPage";
import { LiveRoomPage } from "./live/LiveRoomPage";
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
      { path: "verify", element: <VerifyPage /> },
      { path: "verify/:code", element: <VerifyPage /> },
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
      {
        // The server decides who may join: the course's instructor and its enrolled students.
        element: <RequireRole roles={["STUDENT", "INSTRUCTOR"]} />,
        children: [{ path: "live/:sessionId", element: <LiveRoomPage /> }],
      },
      {
        element: <RequireRole roles={["INSTRUCTOR"]} />,
        children: [
          { path: "teach", element: <InstructorCoursesPage /> },
          { path: "teach/revenue", element: <RevenuePage scope="instructor" /> },
          { path: "teach/new", element: <NewCoursePage /> },
          { path: "teach/courses/:courseId", element: <CourseBuilderPage /> },
        ],
      },
      {
        element: <RequireRole roles={["ADMIN"]} />,
        children: [
          { path: "admin/revenue", element: <RevenuePage scope="platform" /> },
          { path: "admin/courses", element: <AdminCoursesPage /> },
          { path: "admin/payouts", element: <AdminPayoutsPage /> },
          { path: "admin/review", element: <ReviewQueuePage /> },
          { path: "admin/review/:courseId", element: <ReviewCoursePage /> },
        ],
      },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];
