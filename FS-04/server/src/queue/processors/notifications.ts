import type { Job } from "bullmq";
import type { NotificationType, Prisma } from "../../generated/prisma/client.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import type { EventJobData } from "../dispatch.js";

interface EventIssue {
  id: string;
  key: string;
  title: string;
  projectId: string;
}

interface EventSprint {
  id: string;
  name: string;
  projectId: string;
}

type Payload = {
  issue?: EventIssue & { reporterId?: string; assigneeId?: string | null };
  assigneeId?: string;
  comment?: { id: string; body: string };
  mentionedUserIds?: string[];
  sprint?: EventSprint;
  assigneeIds?: string[];
};

interface Recipient {
  userId: string;
  type: NotificationType;
}

const EXCERPT_LENGTH = 140;

/** Who is notified of an event, and how. The first entry for a user wins (a mention beats a plain comment). */
export function recipientsFor(type: string, payload: Payload): Recipient[] {
  switch (type) {
    case "issue.assigned":
      return payload.assigneeId ? [{ userId: payload.assigneeId, type: "ISSUE_ASSIGNED" }] : [];
    case "comment.created": {
      const mentioned = (payload.mentionedUserIds ?? []).map((userId) => ({ userId, type: "MENTIONED" as const }));
      const involved = [payload.issue?.reporterId, payload.issue?.assigneeId]
        .filter((id): id is string => Boolean(id))
        .map((userId) => ({ userId, type: "COMMENT_ADDED" as const }));
      return [...mentioned, ...involved];
    }
    case "sprint.started":
      return (payload.assigneeIds ?? []).map((userId) => ({ userId, type: "SPRINT_STARTED" as const }));
    case "sprint.completed":
      return (payload.assigneeIds ?? []).map((userId) => ({ userId, type: "SPRINT_COMPLETED" as const }));
    default:
      return [];
  }
}

function excerpt(body: string) {
  const text = body.replace(/\s+/g, " ").trim();
  return text.length > EXCERPT_LENGTH ? `${text.slice(0, EXCERPT_LENGTH - 1)}…` : text;
}

/** Creates the in-app notifications for one outbox event. Safe to run more than once. */
export async function processNotifications(job: Job<EventJobData>): Promise<{ created: number }> {
  const event = await prisma.domainEvent.findUnique({ where: { id: job.data.eventId } });
  if (!event) {
    logger.warn({ eventId: job.data.eventId }, "notification event not found");
    return { created: 0 };
  }
  const payload = event.payload as Payload;

  const seen = new Set<string>();
  const recipients = recipientsFor(event.type, payload).filter((r) => {
    if (r.userId === event.actorId || seen.has(r.userId)) return false;
    seen.add(r.userId);
    return true;
  });
  if (recipients.length === 0) return { created: 0 };

  // Only people who are still members (one may have been removed since the event).
  const members = await prisma.membership.findMany({
    where: { workspaceId: event.workspaceId, userId: { in: recipients.map((r) => r.userId) } },
    select: { userId: true },
  });
  const memberIds = new Set(members.map((m) => m.userId));
  const actor = event.actorId
    ? await prisma.user.findUnique({ where: { id: event.actorId }, select: { id: true, name: true } })
    : null;

  const data = {
    actor,
    issue: payload.issue
      ? { id: payload.issue.id, key: payload.issue.key, title: payload.issue.title, projectId: payload.issue.projectId }
      : undefined,
    sprint: payload.sprint
      ? { id: payload.sprint.id, name: payload.sprint.name, projectId: payload.sprint.projectId }
      : undefined,
    excerpt: payload.comment ? excerpt(payload.comment.body) : undefined,
  };

  const result = await prisma.notification.createMany({
    data: recipients
      .filter((r) => memberIds.has(r.userId))
      .map((r) => ({
        workspaceId: event.workspaceId,
        userId: r.userId,
        type: r.type,
        eventId: event.id,
        actorId: event.actorId,
        issueId: payload.issue?.id,
        sprintId: payload.sprint?.id,
        data: JSON.parse(JSON.stringify(data)) as Prisma.InputJsonValue,
        createdAt: event.createdAt,
      })),
    skipDuplicates: true,
  });
  return { created: result.count };
}
