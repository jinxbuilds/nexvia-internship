import type { Prisma } from "../generated/prisma/client.js";
import type { Db } from "./prisma.js";

export interface AuditEntry {
  actorId: string;
  action: string;
  entity: string;
  entityId: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
}

/** Writes one audit row. Pass the transaction client so the entry commits with the change it records. */
export function audit(db: Db, entry: AuditEntry) {
  return db.auditLog.create({ data: entry });
}
