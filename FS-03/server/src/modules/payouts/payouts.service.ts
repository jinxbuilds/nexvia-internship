import type { PayoutStatus } from "../../generated/prisma/client.js";
import { audit } from "../../lib/audit.js";
import { conflict, notFound } from "../../lib/errors.js";
import { prisma, type Db } from "../../lib/prisma.js";

export interface PayoutTotals {
  /** Everything earned: pending + held + paid. Equals the instructor share of all PAID payments. */
  earnedCents: number;
  pendingCents: number;
  heldCents: number;
  paidCents: number;
}

/**
 * Creates the missing payout rows for PAID payments. Idempotent (the unique paymentId makes a
 * repeat a no-op), so it is safe to call before any read and at settlement time.
 */
export async function ensurePayouts(db: Db = prisma) {
  await db.$executeRaw`
    INSERT INTO "Payout" ("id", "paymentId", "instructorId", "amountCents", "updatedAt")
    SELECT gen_random_uuid(), p."id", p."instructorId", p."instructorShareCents", CURRENT_TIMESTAMP
    FROM "Payment" p
    WHERE p."status" = 'PAID'
    ON CONFLICT ("paymentId") DO NOTHING`;
}

/** Payout totals for one instructor, or (null) the whole platform. One SQL aggregation. */
export async function payoutTotals(instructorId: string | null): Promise<PayoutTotals> {
  const [found] = await prisma.$queryRaw<{ pending: number; held: number; paid: number }[]>`
    SELECT COALESCE(sum("amountCents") FILTER (WHERE status = 'PENDING'), 0)::int AS pending,
           COALESCE(sum("amountCents") FILTER (WHERE status = 'HELD'), 0)::int AS held,
           COALESCE(sum("amountCents") FILTER (WHERE status = 'PAID'), 0)::int AS paid
    FROM "Payout"
    WHERE (${instructorId}::uuid IS NULL OR "instructorId" = ${instructorId}::uuid)`;
  const row = found ?? { pending: 0, held: 0, paid: 0 };
  return {
    earnedCents: row.pending + row.held + row.paid,
    pendingCents: row.pending,
    heldCents: row.held,
    paidCents: row.paid,
  };
}

const rowSelect = {
  id: true,
  amountCents: true,
  status: true,
  reference: true,
  note: true,
  paidAt: true,
  updatedAt: true,
  createdAt: true,
  payment: { select: { paidAt: true, course: { select: { id: true, title: true } }, user: { select: { name: true } } } },
} as const;

/** The instructor's own payout history (read-only). */
export async function instructorPayouts(instructorId: string) {
  await ensurePayouts();
  const [totals, rows] = await Promise.all([
    payoutTotals(instructorId),
    prisma.payout.findMany({ where: { instructorId }, select: rowSelect, orderBy: { createdAt: "desc" } }),
  ]);
  return { totals, data: rows.map(present) };
}

/** Admin view: per-instructor totals plus the payout rows, optionally filtered. */
export async function adminPayouts(filter: { status?: PayoutStatus; instructorId?: string }) {
  await ensurePayouts();
  const [totals, perInstructor, rows] = await Promise.all([
    payoutTotals(null),
    prisma.$queryRaw<
      { instructorId: string; name: string; email: string; pending: number; held: number; paid: number }[]
    >`
      SELECT u.id AS "instructorId", u.name, u.email,
             COALESCE(sum(po."amountCents") FILTER (WHERE po.status = 'PENDING'), 0)::int AS pending,
             COALESCE(sum(po."amountCents") FILTER (WHERE po.status = 'HELD'), 0)::int AS held,
             COALESCE(sum(po."amountCents") FILTER (WHERE po.status = 'PAID'), 0)::int AS paid
      FROM "Payout" po JOIN "User" u ON u.id = po."instructorId"
      GROUP BY u.id, u.name, u.email
      ORDER BY u.name`,
    prisma.payout.findMany({
      where: { status: filter.status, instructorId: filter.instructorId },
      select: { ...rowSelect, instructorId: true, updatedById: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const names = await prisma.user.findMany({
    where: { id: { in: [...new Set(rows.flatMap((r) => [r.instructorId, r.updatedById ?? r.instructorId]))] } },
    select: { id: true, name: true, email: true },
  });
  const byId = new Map(names.map((u) => [u.id, u]));
  return {
    totals,
    instructors: perInstructor.map((r) => ({
      instructorId: r.instructorId,
      name: r.name,
      email: r.email,
      earnedCents: r.pending + r.held + r.paid,
      pendingCents: r.pending,
      heldCents: r.held,
      paidCents: r.paid,
    })),
    data: rows.map((r) => ({
      ...present(r),
      instructor: byId.get(r.instructorId) ?? null,
      updatedBy: r.updatedById ? (byId.get(r.updatedById)?.name ?? null) : null,
    })),
  };
}

function present<T extends { payment: { paidAt: Date | null; course: { id: string; title: string }; user: { name: string } } }>(r: T) {
  const { payment, ...rest } = r;
  return { ...rest, course: payment.course, student: payment.user.name, soldAt: payment.paidAt };
}

export type PayoutAction = "hold" | "release" | "pay";

const transitions: Record<PayoutAction, { from: PayoutStatus[]; to: PayoutStatus }> = {
  hold: { from: ["PENDING"], to: "HELD" },
  release: { from: ["HELD"], to: "PENDING" },
  pay: { from: ["PENDING", "HELD"], to: "PAID" },
};

/**
 * Moves a payout along PENDING <-> HELD -> PAID. The conditional update (WHERE status IN from)
 * keeps two admins from both succeeding, and the audit entry commits with the change. PAID is final.
 */
export async function transition(
  payoutId: string,
  actorId: string,
  action: PayoutAction,
  input: { reference?: string; note?: string },
) {
  const rule = transitions[action];
  return prisma.$transaction(async (tx) => {
    const before = await tx.payout.findUnique({ where: { id: payoutId } });
    if (!before) throw notFound("Payout");
    const { count } = await tx.payout.updateMany({
      where: { id: payoutId, status: { in: rule.from } },
      data: {
        status: rule.to,
        updatedById: actorId,
        ...(action === "pay" ? { paidAt: new Date(), reference: input.reference, note: input.note ?? before.note } : {}),
        ...(action === "hold" && input.note !== undefined ? { note: input.note } : {}),
      },
    });
    if (count === 0) {
      throw conflict(`A ${before.status.toLowerCase()} payout cannot be ${action === "pay" ? "marked paid" : action === "hold" ? "held" : "released"}`, "INVALID_PAYOUT_STATE");
    }
    const after = await tx.payout.findUniqueOrThrow({ where: { id: payoutId } });
    await audit(tx, {
      actorId,
      action: `payout.${action}`,
      entity: "Payout",
      entityId: payoutId,
      before: { status: before.status, reference: before.reference, note: before.note },
      after: { status: after.status, reference: after.reference, note: after.note },
    });
    return after;
  });
}
