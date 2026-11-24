import type { TenantTx } from "../../lib/tenant-prisma.js";

// "@" followed by an email address, e.g. "thanks @dana@example.com!".
const MENTION = /(?:^|[^\w@])@([a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})/gi;

/** Email addresses mentioned in a comment body, lower-cased and without duplicates. */
export function mentionedEmails(body: string): string[] {
  const emails = new Set<string>();
  for (const match of body.matchAll(MENTION)) emails.add(match[1]!.toLowerCase());
  return [...emails];
}

/** User ids of current workspace members mentioned by email in the body. */
export async function mentionedMemberIds(tx: TenantTx, body: string): Promise<string[]> {
  const emails = mentionedEmails(body);
  if (emails.length === 0) return [];
  const members = await tx.membership.findMany({
    where: { user: { email: { in: emails, mode: "insensitive" } } },
    select: { userId: true },
  });
  return members.map((m) => m.userId);
}
