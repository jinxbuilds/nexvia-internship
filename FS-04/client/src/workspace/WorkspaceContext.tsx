import { createContext, useContext } from "react";
import type { Permission, Workspace } from "../api/types";

export interface WorkspaceContextValue {
  slug: string;
  workspace: Workspace;
  /** UI-only check used to hide actions; the server enforces every permission anyway. */
  can: (permission: Permission) => boolean;
}

export const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace must be used inside a workspace route");
  return value;
}
