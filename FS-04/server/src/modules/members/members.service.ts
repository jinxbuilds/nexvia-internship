import { can } from "../../auth/permissions.js";
import type { Role } from "../../generated/prisma/client.js";
import { assertWithinLimit } from "../../billing/limits.js";
import { writeAudit } from "../../lib/audit.js";
import { conflict, forbidden, notFound } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import type { TenantTx } from "../../lib/tenant-prisma.js";
import type { TenantContext } from "../../types/express.js";
import type { AddMemberInput } from "./members.schemas.js";

const memberSelect = {
  userId: true,
  role: true,
  createdAt: true,
  user: { select: { name: true, email: true } },
} as const;

type MemberRow = { userId: string; role: Role; createdAt: Date; user: { name: string; email: string } };

const toDto = (m: MemberRow) => ({
  userId: m.userId,
  name: m.user.name,
  email: m.user.email,
  role: m.role,
  joinedAt: m.createdAt,
});

export async function list(ctx: TenantContext) {
  const members = await ctx.db.membership.findMany({ select: memberSelect, orderBy: { createdAt: "asc" } });
  return members.map(toDto);
}

export async function add(ctx: TenantContext, input: AddMemberInput) {
  if (input.role === "OWNER" && ctx.role !== "OWNER") throw forbidden("Only owners can add owners");

  const user = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
  if (!user) throw notFound("Registered user with this email");

  return ctx.db.$transaction(async (tx) => {
    const existing = await tx.membership.findFirst({ where: { userId: user.id }, select: { id: true } });
    if (existing) throw conflict("This user is already a member", "ALREADY_MEMBER");
    await assertWithinLimit(tx, ctx, "members");

    const member = await tx.membership.create({
      data: { workspaceId: ctx.workspaceId, userId: user.id, role: input.role },
      select: memberSelect,
    });
    await writeAudit(tx, ctx, {
      entityType: "member",
      entityId: user.id,
      action: "member.added",
      after: { role: input.role },
    });
    return toDto(member);
  });
}

async function findMember(tx: TenantTx, userId: string) {
  const member = await tx.membership.findFirst({ where: { userId }, select: memberSelect });
  if (!member) throw notFound("Member");
  return member;
}

async function assertNotLastOwner(tx: TenantTx) {
  const owners = await tx.membership.count({ where: { role: "OWNER" } });
  if (owners <= 1) throw conflict("A workspace must keep at least one owner", "LAST_OWNER");
}

export async function changeRole(ctx: TenantContext, userId: string, role: Role) {
  return ctx.db.$transaction(async (tx) => {
    const member = await findMember(tx, userId);
    // Only owners may touch owner roles (promote to or demote from OWNER).
    if ((member.role === "OWNER" || role === "OWNER") && ctx.role !== "OWNER") {
      throw forbidden("Only owners can change owner roles");
    }
    if (member.role === role) return toDto(member);
    if (member.role === "OWNER") await assertNotLastOwner(tx);

    const updated = await tx.membership.update({
      where: { workspaceId_userId: { workspaceId: ctx.workspaceId, userId } },
      data: { role },
      select: memberSelect,
    });
    await writeAudit(tx, ctx, {
      entityType: "member",
      entityId: userId,
      action: "member.role_changed",
      before: { role: member.role },
      after: { role },
    });
    return toDto(updated);
  });
}

/** Removes a member. Anyone may leave; removing others needs member:manage. */
export async function remove(ctx: TenantContext, userId: string) {
  const isSelf = userId === ctx.userId;
  if (!isSelf && !can(ctx.role, "member:manage")) throw forbidden();

  await ctx.db.$transaction(async (tx) => {
    const member = await findMember(tx, userId);
    if (!isSelf && member.role === "OWNER" && ctx.role !== "OWNER") {
      throw forbidden("Only owners can remove owners");
    }
    if (member.role === "OWNER") await assertNotLastOwner(tx);

    // Issues stay in the workspace; they just lose their assignee.
    await tx.issue.updateMany({ where: { assigneeId: userId }, data: { assigneeId: null } });
    await tx.membership.delete({ where: { workspaceId_userId: { workspaceId: ctx.workspaceId, userId } } });
    await writeAudit(tx, ctx, {
      entityType: "member",
      entityId: userId,
      action: isSelf ? "member.left" : "member.removed",
      before: { role: member.role },
    });
  });
}
