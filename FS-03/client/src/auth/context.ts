import { createContext, useContext } from "react";
import type { User } from "../api/types";

// Kept apart from AuthProvider so the context object survives hot reloads of the
// API layer in development (a re-created context would orphan mounted consumers).

export interface AuthState {
  user: User | null;
  /** True until the first session check has finished. */
  loading: boolean;
  /** The session check itself failed (server unreachable), as opposed to "not signed in". */
  error: Error | null;
  setUser: (user: User | null) => void;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthState | null>(null);
export const sessionKey = ["session"] as const;

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

/** Where each role lands after signing in. */
export function homeFor(user: User): string {
  if (user.role === "INSTRUCTOR") return "/teach";
  if (user.role === "ADMIN") return "/admin/review";
  return "/my-learning";
}
