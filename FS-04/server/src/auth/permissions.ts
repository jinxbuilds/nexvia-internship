import type { Role } from "../generated/prisma/client.js";

const ALL: readonly Role[] = ["OWNER", "ADMIN", "MEMBER", "VIEWER"];
const CONTRIBUTORS: readonly Role[] = ["OWNER", "ADMIN", "MEMBER"];
const ADMINS: readonly Role[] = ["OWNER", "ADMIN"];
const OWNERS: readonly Role[] = ["OWNER"];

/** The single source of truth for what each workspace role may do. */
export const PERMISSIONS = {
  "workspace:read": ALL,
  "workspace:update": OWNERS,
  "workspace:delete": OWNERS,

  "member:read": ALL,
  "member:manage": ADMINS,

  "project:read": ALL,
  "project:write": ADMINS,

  "board:read": ALL,
  "board:write": ADMINS,

  "workflow:write": ADMINS,

  "sprint:read": ALL,
  "sprint:write": ADMINS,

  "issue:read": ALL,
  "issue:write": CONTRIBUTORS,
  "issue:delete": ADMINS,

  "comment:read": ALL,
  "comment:write": CONTRIBUTORS,
  // Delete other people's comments (everyone may delete their own).
  "comment:moderate": ADMINS,

  "attachment:read": ALL,
  "attachment:write": CONTRIBUTORS,
  // Delete other people's attachments (uploaders may delete their own).
  "attachment:moderate": ADMINS,

  "audit:read": ADMINS,

  // Sprint reports and weekly workspace summaries.
  "report:read": ALL,

  // Webhook endpoints, their secrets and delivery logs.
  "webhook:manage": ADMINS,

  // Plan, status and usage are visible to every member; only owners change the subscription.
  "billing:read": ALL,
  "billing:manage": OWNERS,
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

/** Every permission the role grants; sent to the client so it can hide unavailable actions. */
export function permissionsFor(role: Role): Permission[] {
  return (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(role, p));
}
