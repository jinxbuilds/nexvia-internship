import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, type ReactNode } from "react";
import { authApi, keys } from "../api/endpoints";
import type { Me } from "../api/types";

interface AuthContextValue {
  user: Me | null;
  isLoading: boolean;
  /** Error other than "not logged in" while restoring the session. */
  error: unknown;
  login: (input: { email: string; password: string }) => Promise<void>;
  register: (input: { email: string; name: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<unknown>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Restores the session on page load; `null` means "signed out". */
async function fetchMe(): Promise<Me | null> {
  return (await authApi.session()).user;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: keys.me, queryFn: fetchMe, staleTime: 60_000 });

  const afterSignIn = async () => {
    // Drop anything cached for a previous user, then load the new profile.
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
    await queryClient.fetchQuery({ queryKey: keys.me, queryFn: fetchMe, staleTime: 0 });
  };

  const loginMutation = useMutation({ mutationFn: authApi.login, onSuccess: afterSignIn });
  const registerMutation = useMutation({ mutationFn: authApi.register, onSuccess: afterSignIn });
  const logoutMutation = useMutation({
    mutationFn: authApi.logout,
    onSettled: () => {
      queryClient.clear();
      queryClient.setQueryData(keys.me, null);
    },
  });

  const value: AuthContextValue = {
    user: me.data ?? null,
    isLoading: me.isPending,
    error: me.error,
    login: async (input) => {
      await loginMutation.mutateAsync(input);
    },
    register: async (input) => {
      await registerMutation.mutateAsync(input);
    },
    logout: async () => {
      await logoutMutation.mutateAsync();
    },
    refresh: () => me.refetch(),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside <AuthProvider>");
  return value;
}
