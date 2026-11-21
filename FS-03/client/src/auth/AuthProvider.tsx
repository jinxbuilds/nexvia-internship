import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { auth } from "../api/endpoints";
import type { User } from "../api/types";
import { AuthContext, sessionKey, type AuthState } from "./context";

/** Restores the session on load and keeps the signed-in user in the query cache. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const session = useQuery({ queryKey: sessionKey, queryFn: auth.session, staleTime: Infinity });

  const setUser = useCallback(
    (user: User | null) => {
      // Everything cached so far belongs to the previous user.
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== sessionKey[0] });
      queryClient.setQueryData(sessionKey, { user });
    },
    [queryClient],
  );

  // Logging out leaves the (possibly protected) page first and clears the user only
  // once the catalog has rendered; clearing it earlier would let the old page's
  // guard redirect to the login page instead.
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [signingOut, setSigningOut] = useState(false);
  useEffect(() => {
    if (signingOut && pathname === "/") {
      setSigningOut(false);
      setUser(null);
    }
  }, [signingOut, pathname, setUser]);

  const logout = useCallback(async () => {
    await auth.logout();
    setSigningOut(true);
    await navigate("/", { replace: true });
  }, [navigate]);

  const value = useMemo<AuthState>(
    () => ({
      user: session.data?.user ?? null,
      loading: session.isPending,
      error: session.error,
      setUser,
      logout,
    }),
    [session.data, session.isPending, session.error, setUser, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
