import { Prisma } from "../generated/prisma/client.js";
import type { PrismaDb } from "./prisma.js";

/** Models that carry a `workspaceId` column and must always be filtered by it. */
export const TENANT_MODELS: ReadonlySet<string> = new Set([
  "Membership",
  "Project",
  "Workflow",
  "WorkflowStatus",
  "WorkflowTransition",
  "Board",
  "Sprint",
  "Issue",
  "Comment",
  "Attachment",
  "AuditLog",
  "DomainEvent",
  "Notification",
  "Webhook",
  "WebhookDelivery",
  "SprintReport",
  "WorkspaceSummary",
  "Subscription",
]);

const WHERE_OPERATIONS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "delete",
  "deleteMany",
]);

export class TenantScopeError extends Error {}

type Data = Record<string, unknown>;

function withWorkspaceData(data: unknown, workspaceId: string, model: string): Data {
  const row = (data ?? {}) as Data;
  if (row.workspaceId !== undefined && row.workspaceId !== workspaceId) {
    throw new TenantScopeError(`Refusing to write ${model} into another workspace`);
  }
  return { ...row, workspaceId };
}

/**
 * Returns a Prisma client whose every query on a tenant-owned model is
 * restricted to `workspaceId`:
 *  - reads, updates, deletes and counts get `workspaceId` added to `where`
 *    (so a foreign id simply matches nothing and behaves as "not found");
 *  - creates get `workspaceId` filled in, and writing another workspace id throws.
 *
 * Nested reads/writes through relations stay inside the workspace because every
 * relation between tenant-owned tables is a compound foreign key that includes
 * workspaceId (see prisma/schema.prisma).
 */
export function tenantClient(base: PrismaDb, workspaceId: string) {
  return base.$extends({
    name: "tenant-scope",
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!TENANT_MODELS.has(model)) return query(args);
          const a = (args ?? {}) as Data;

          if (WHERE_OPERATIONS.has(operation)) {
            a.where = { ...((a.where as Data | undefined) ?? {}), workspaceId };
          } else if (operation === "create") {
            a.data = withWorkspaceData(a.data, workspaceId, model);
          } else if (operation === "createMany" || operation === "createManyAndReturn") {
            const rows = Array.isArray(a.data) ? a.data : [a.data];
            a.data = rows.map((row) => withWorkspaceData(row, workspaceId, model));
          } else if (operation === "upsert") {
            a.where = { ...((a.where as Data | undefined) ?? {}), workspaceId };
            a.create = withWorkspaceData(a.create, workspaceId, model);
          } else {
            throw new TenantScopeError(`Operation ${operation} is not supported on tenant model ${model}`);
          }
          return query(a as typeof args);
        },
      },
    },
  });
}

export type TenantDb = ReturnType<typeof tenantClient>;
/** Interactive-transaction client of a tenant-scoped client (also scoped). */
export type TenantTx = Parameters<Parameters<TenantDb["$transaction"]>[0]>[0];

export { Prisma };
