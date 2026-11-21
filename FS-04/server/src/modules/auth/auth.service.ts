import argon2 from "argon2";
import { conflict, unauthorized } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import type { LoginInput, RegisterInput } from "./auth.schemas.js";

const publicUser = { id: true, email: true, name: true, createdAt: true } as const;

// Verifying against a fixed hash when the email is unknown keeps login timing
// similar for existing and non-existing accounts.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= argon2.hash("not-a-real-password-placeholder"));

export async function register(input: RegisterInput) {
  const existing = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
  if (existing) throw conflict("An account with this email already exists", "EMAIL_TAKEN");

  const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
  return prisma.user.create({
    data: { email: input.email, name: input.name, passwordHash },
    select: publicUser,
  });
}

export async function login(input: LoginInput) {
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user) {
    await argon2.verify(await getDummyHash(), input.password);
    throw unauthorized("Invalid email or password");
  }
  const ok = await argon2.verify(user.passwordHash, input.password);
  if (!ok) throw unauthorized("Invalid email or password");
  return { id: user.id, email: user.email, name: user.name, createdAt: user.createdAt };
}

export async function getProfile(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: publicUser });
  const memberships = await prisma.membership.findMany({
    where: { userId },
    select: { role: true, workspace: { select: { id: true, name: true, slug: true } } },
    orderBy: { createdAt: "asc" },
  });
  return {
    ...user,
    workspaces: memberships.map((m) => ({ ...m.workspace, role: m.role })),
  };
}
