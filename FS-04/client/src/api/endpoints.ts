import { api, apiBase } from "./client";
import type {
  AppNotification,
  Attachment,
  AuditEntry,
  BillingOverview,
  CheckoutStart,
  RazorpayPaymentResult,
  Board,
  BoardKind,
  BoardView,
  IssueCard,
  IssueComment,
  IssueDetail,
  IssuePriority,
  IssueType,
  ListResponse,
  Me,
  Member,
  Project,
  Role,
  Sprint,
  SprintReport,
  SprintReportSummary,
  StatusCategory,
  UploadTarget,
  User,
  Webhook,
  WebhookDelivery,
  WebhookEvent,
  WeeklySummary,
  Workflow,
  Workspace,
  WorkspaceSummary,
} from "./types";

const w = (slug: string) => `/w/${encodeURIComponent(slug)}`;

/** TanStack Query keys. Everything under one workspace starts with ["w", slug]. */
export const keys = {
  me: ["me"] as const,
  workspaces: ["workspaces"] as const,
  workspace: (slug: string) => ["w", slug] as const,
  members: (slug: string) => ["w", slug, "members"] as const,
  projects: (slug: string) => ["w", slug, "projects"] as const,
  project: (slug: string, projectId: string) => ["w", slug, "projects", projectId] as const,
  workflow: (slug: string, projectId: string) => ["w", slug, "workflow", projectId] as const,
  boards: (slug: string, projectId: string) => ["w", slug, "boards", projectId] as const,
  board: (slug: string, boardId: string) => ["w", slug, "board", boardId] as const,
  boardsAll: (slug: string) => ["w", slug, "board"] as const,
  issues: (slug: string, projectId: string) => ["w", slug, "issues", projectId] as const,
  issuesAll: (slug: string) => ["w", slug, "issues"] as const,
  issue: (slug: string, issueId: string) => ["w", slug, "issue", issueId] as const,
  sprints: (slug: string, projectId: string) => ["w", slug, "sprints", projectId] as const,
  audit: (slug: string, entityType: string) => ["w", slug, "audit", entityType] as const,
  comments: (slug: string, issueId: string) => ["w", slug, "comments", issueId] as const,
  attachments: (slug: string, issueId: string) => ["w", slug, "attachments", issueId] as const,
  notifications: (slug: string) => ["w", slug, "notifications"] as const,
  unreadCount: (slug: string) => ["w", slug, "notifications", "unread"] as const,
  webhooks: (slug: string) => ["w", slug, "webhooks"] as const,
  deliveries: (slug: string, webhookId: string) => ["w", slug, "webhooks", webhookId, "deliveries"] as const,
  sprintReports: (slug: string) => ["w", slug, "reports", "sprints"] as const,
  sprintReport: (slug: string, sprintId: string) => ["w", slug, "reports", "sprints", sprintId] as const,
  weekly: (slug: string) => ["w", slug, "reports", "weekly"] as const,
  billing: (slug: string) => ["w", slug, "billing"] as const,
};

// --- auth ---
export const authApi = {
  /** Current session: `{ user: null }` (200) when signed out. */
  session: () => api<{ user: Me | null }>("/auth/session"),
  login: (body: { email: string; password: string }) => api<User>("/auth/login", { method: "POST", body }),
  register: (body: { email: string; name: string; password: string }) =>
    api<User>("/auth/register", { method: "POST", body }),
  logout: () => api<void>("/auth/logout", { method: "POST" }),
};

// --- workspaces & members ---
export const workspaceApi = {
  list: () => api<ListResponse<WorkspaceSummary>>("/workspaces"),
  create: (body: { name: string; slug?: string }) => api<WorkspaceSummary>("/workspaces", { method: "POST", body }),
  get: (slug: string) => api<Workspace>(w(slug)),
  members: (slug: string) => api<ListResponse<Member>>(`${w(slug)}/members`),
  addMember: (slug: string, body: { email: string; role: Role }) =>
    api<Member>(`${w(slug)}/members`, { method: "POST", body }),
  changeRole: (slug: string, userId: string, role: Role) =>
    api<Member>(`${w(slug)}/members/${userId}`, { method: "PATCH", body: { role } }),
  removeMember: (slug: string, userId: string) => api<void>(`${w(slug)}/members/${userId}`, { method: "DELETE" }),
};

// --- projects, workflow, boards ---
export const projectApi = {
  list: (slug: string) => api<ListResponse<Project>>(`${w(slug)}/projects`),
  get: (slug: string, projectId: string) => api<Project>(`${w(slug)}/projects/${projectId}`),
  create: (slug: string, body: { key: string; name: string; description?: string }) =>
    api<Project>(`${w(slug)}/projects`, { method: "POST", body }),
  workflow: (slug: string, projectId: string) => api<Workflow>(`${w(slug)}/projects/${projectId}/workflow`),
  boards: (slug: string, projectId: string) => api<ListResponse<Board>>(`${w(slug)}/projects/${projectId}/boards`),
  createBoard: (slug: string, projectId: string, body: { name: string; kind: BoardKind }) =>
    api<Board>(`${w(slug)}/projects/${projectId}/boards`, { method: "POST", body }),
  board: (slug: string, boardId: string) => api<BoardView>(`${w(slug)}/boards/${boardId}`),
};

// --- workflow editor (OWNER / ADMIN); every call returns the updated workflow ---
export const workflowApi = {
  addStatus: (slug: string, projectId: string, body: { name: string; category: StatusCategory }) =>
    api<Workflow>(`${w(slug)}/projects/${projectId}/workflow/statuses`, { method: "POST", body }),
  updateStatus: (slug: string, statusId: string, body: { name?: string; category?: StatusCategory }) =>
    api<Workflow>(`${w(slug)}/workflow-statuses/${statusId}`, { method: "PATCH", body }),
  reorder: (slug: string, projectId: string, statusIds: string[]) =>
    api<Workflow>(`${w(slug)}/projects/${projectId}/workflow/statuses/reorder`, { method: "POST", body: { statusIds } }),
  deleteStatus: (slug: string, statusId: string, moveToStatusId: string | null) =>
    api<Workflow>(`${w(slug)}/workflow-statuses/${statusId}`, {
      method: "DELETE",
      query: moveToStatusId ? { moveToStatusId } : {},
    }),
  setTransitions: (slug: string, projectId: string, transitions: { fromStatusId: string; toStatusId: string }[]) =>
    api<Workflow>(`${w(slug)}/projects/${projectId}/workflow/transitions`, { method: "PATCH", body: { transitions } }),
};

// --- issues ---
export interface IssueInput {
  title: string;
  description?: string | null;
  type: IssueType;
  priority: IssuePriority;
  storyPoints?: number | null;
  assigneeId?: string | null;
  sprintId?: string | null;
}

export interface MoveInput {
  statusId: string;
  prevIssueId: string | null;
  nextIssueId: string | null;
}

export const issueApi = {
  list: (slug: string, projectId: string, query: { limit?: number } = {}) =>
    api<{ data: IssueCard[]; total: number }>(`${w(slug)}/projects/${projectId}/issues`, { query }),
  get: (slug: string, issueId: string) => api<IssueDetail>(`${w(slug)}/issues/${issueId}`),
  create: (slug: string, projectId: string, body: IssueInput) =>
    api<IssueDetail>(`${w(slug)}/projects/${projectId}/issues`, { method: "POST", body }),
  update: (slug: string, issueId: string, body: Partial<Omit<IssueInput, "sprintId">>) =>
    api<IssueDetail>(`${w(slug)}/issues/${issueId}`, { method: "PATCH", body }),
  remove: (slug: string, issueId: string) => api<void>(`${w(slug)}/issues/${issueId}`, { method: "DELETE" }),
  move: (slug: string, issueId: string, body: MoveInput) =>
    api<IssueDetail>(`${w(slug)}/issues/${issueId}/move`, { method: "POST", body }),
  setSprint: (slug: string, issueId: string, sprintId: string | null) =>
    api<IssueDetail>(`${w(slug)}/issues/${issueId}/sprint`, { method: "POST", body: { sprintId } }),
};

// --- comments ---
export const commentApi = {
  list: (slug: string, issueId: string, query: { cursor?: string; limit?: number }) =>
    api<{ data: IssueComment[]; nextCursor: string | null }>(`${w(slug)}/issues/${issueId}/comments`, { query }),
  create: (slug: string, issueId: string, body: string) =>
    api<IssueComment>(`${w(slug)}/issues/${issueId}/comments`, { method: "POST", body: { body } }),
  update: (slug: string, commentId: string, body: string) =>
    api<IssueComment>(`${w(slug)}/comments/${commentId}`, { method: "PATCH", body: { body } }),
  remove: (slug: string, commentId: string) => api<void>(`${w(slug)}/comments/${commentId}`, { method: "DELETE" }),
};

// --- attachments ---
export const attachmentApi = {
  list: (slug: string, issueId: string) => api<ListResponse<Attachment>>(`${w(slug)}/issues/${issueId}/attachments`),
  requestUpload: (slug: string, issueId: string, body: { fileName: string; contentType: string; sizeBytes: number }) =>
    api<{ attachment: Attachment; upload: UploadTarget }>(`${w(slug)}/issues/${issueId}/attachments`, {
      method: "POST",
      body,
    }),
  confirm: (slug: string, attachmentId: string) =>
    api<Attachment>(`${w(slug)}/attachments/${attachmentId}/confirm`, { method: "POST", body: {} }),
  downloadUrl: (slug: string, attachmentId: string) =>
    api<{ url: string; expiresAt: string }>(`${w(slug)}/attachments/${attachmentId}/download`),
  remove: (slug: string, attachmentId: string) =>
    api<void>(`${w(slug)}/attachments/${attachmentId}`, { method: "DELETE" }),
};

// --- sprints ---
export const sprintApi = {
  list: (slug: string, projectId: string) => api<ListResponse<Sprint>>(`${w(slug)}/projects/${projectId}/sprints`),
  create: (slug: string, projectId: string, body: { name: string; goal?: string; startDate?: string; endDate?: string }) =>
    api<Sprint>(`${w(slug)}/projects/${projectId}/sprints`, { method: "POST", body }),
  start: (slug: string, sprintId: string) => api<Sprint>(`${w(slug)}/sprints/${sprintId}/start`, { method: "POST", body: {} }),
  complete: (slug: string, sprintId: string, moveOpenIssuesTo: string | null) =>
    api<Sprint & { summary: { completedIssues: number; movedIssues: number } }>(
      `${w(slug)}/sprints/${sprintId}/complete`,
      { method: "POST", body: { moveOpenIssuesTo } },
    ),
  remove: (slug: string, sprintId: string) => api<void>(`${w(slug)}/sprints/${sprintId}`, { method: "DELETE" }),
};

// --- audit ---
export const auditApi = {
  list: (slug: string, query: { entityType?: string; before?: string; limit?: number }) =>
    api<{ data: AuditEntry[]; nextBefore: string | null }>(`${w(slug)}/audit-log`, { query }),
};

// --- notifications (always the signed-in user's own) ---
export const notificationApi = {
  list: (slug: string, query: { unread?: boolean; cursor?: string; limit?: number } = {}) =>
    api<{ data: AppNotification[]; nextCursor: string | null }>(`${w(slug)}/notifications`, { query }),
  unreadCount: (slug: string) => api<{ count: number }>(`${w(slug)}/notifications/unread-count`),
  markRead: (slug: string, notificationId: string) =>
    api<AppNotification>(`${w(slug)}/notifications/${notificationId}/read`, { method: "POST", body: {} }),
  markAllRead: (slug: string) =>
    api<{ updated: number }>(`${w(slug)}/notifications/read-all`, { method: "POST", body: {} }),
};

// --- webhooks (OWNER / ADMIN) ---
export const webhookApi = {
  list: (slug: string) => api<{ data: Webhook[]; events: WebhookEvent[] }>(`${w(slug)}/webhooks`),
  /** The response carries the signing secret, which the server never returns again. */
  create: (slug: string, body: { url: string; events: WebhookEvent[] }) =>
    api<Webhook & { secret: string }>(`${w(slug)}/webhooks`, { method: "POST", body }),
  update: (slug: string, webhookId: string, body: { url?: string; events?: WebhookEvent[]; enabled?: boolean }) =>
    api<Webhook>(`${w(slug)}/webhooks/${webhookId}`, { method: "PATCH", body }),
  remove: (slug: string, webhookId: string) => api<void>(`${w(slug)}/webhooks/${webhookId}`, { method: "DELETE" }),
  rotateSecret: (slug: string, webhookId: string) =>
    api<{ secret: string }>(`${w(slug)}/webhooks/${webhookId}/rotate-secret`, { method: "POST", body: {} }),
  ping: (slug: string, webhookId: string) =>
    api<WebhookDelivery>(`${w(slug)}/webhooks/${webhookId}/test`, { method: "POST", body: {} }),
  deliveries: (slug: string, webhookId: string) =>
    api<{ data: WebhookDelivery[] }>(`${w(slug)}/webhooks/${webhookId}/deliveries`),
};

// --- reports ---
export const reportApi = {
  sprints: (slug: string, query: { projectId?: string } = {}) =>
    api<{ data: SprintReportSummary[] }>(`${w(slug)}/reports/sprints`, { query }),
  sprint: (slug: string, sprintId: string) => api<SprintReport>(`${w(slug)}/reports/sprints/${sprintId}`),
  /** Absolute URL of the CSV file; the server sends it as an attachment. */
  sprintCsvUrl: (slug: string, sprintId: string) =>
    new URL(`/api${w(slug)}/reports/sprints/${sprintId}/csv`, apiBase()).toString(),
  weekly: (slug: string) => api<{ data: WeeklySummary[] }>(`${w(slug)}/reports/weekly`),
};

// --- billing (read: every member; checkout, confirm, cancel and portal: OWNER) ---
export const billingApi = {
  overview: (slug: string) => api<BillingOverview>(`${w(slug)}/billing`),
  /** Starts checkout for the Pro plan: Razorpay Checkout options, or a hosted page URL (Stripe). */
  checkout: (slug: string) => api<CheckoutStart>(`${w(slug)}/billing/checkout`, { method: "POST", body: {} }),
  /** Razorpay: the server verifies the payment signature and applies the subscription. */
  confirm: (slug: string, body: RazorpayPaymentResult) =>
    api<BillingOverview>(`${w(slug)}/billing/checkout/confirm`, { method: "POST", body }),
  /** Cancels at the end of the current billing cycle. */
  cancel: (slug: string) => api<BillingOverview>(`${w(slug)}/billing/cancel`, { method: "POST", body: {} }),
  /** Stripe only: URL of the Customer Portal. */
  portal: (slug: string) => api<{ url: string }>(`${w(slug)}/billing/portal`, { method: "POST", body: {} }),
};
