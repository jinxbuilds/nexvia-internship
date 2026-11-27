// Response shapes of the FS-04 API (see FS-04/server/src/modules/*/ *.service.ts).

export type Role = "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";

export type Permission =
  | "billing:read"
  | "billing:manage"
  | "workspace:read"
  | "workspace:update"
  | "workspace:delete"
  | "member:read"
  | "member:manage"
  | "project:read"
  | "project:write"
  | "board:read"
  | "board:write"
  | "workflow:write"
  | "sprint:read"
  | "sprint:write"
  | "issue:read"
  | "issue:write"
  | "issue:delete"
  | "comment:read"
  | "comment:write"
  | "comment:moderate"
  | "attachment:read"
  | "attachment:write"
  | "attachment:moderate"
  | "audit:read"
  | "report:read"
  | "webhook:manage";

export interface User {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  role: Role;
}

export interface Me extends User {
  workspaces: WorkspaceSummary[];
}

export interface Workspace extends WorkspaceSummary {
  permissions: Permission[];
  createdAt: string;
  updatedAt: string;
}

export interface Member {
  userId: string;
  name: string;
  email: string;
  role: Role;
  joinedAt: string;
}

export interface Project {
  id: string;
  key: string;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  _count?: { issues: number; boards?: number; sprints?: number };
}

export type StatusCategory = "TODO" | "IN_PROGRESS" | "DONE";

export interface WorkflowStatus {
  id: string;
  name: string;
  category: StatusCategory;
  position: number;
}

export interface Transition {
  id: string;
  fromStatusId: string;
  toStatusId: string;
}

export interface Workflow {
  id: string;
  name: string;
  projectId: string;
  statuses: WorkflowStatus[];
  transitions: Transition[];
}

export type BoardKind = "KANBAN" | "SCRUM";

export interface Board {
  id: string;
  projectId: string;
  name: string;
  kind: BoardKind;
  createdAt: string;
  updatedAt: string;
}

export type IssueType = "STORY" | "TASK" | "BUG" | "EPIC";
export type IssuePriority = "LOWEST" | "LOW" | "MEDIUM" | "HIGH" | "HIGHEST";

export interface IssueCard {
  id: string;
  key: string;
  title: string;
  type: IssueType;
  priority: IssuePriority;
  storyPoints: number | null;
  statusId: string;
  rank: string;
  sprintId: string | null;
  assigneeId: string | null;
  assignee: { id: string; name: string } | null;
  updatedAt: string;
}

export interface IssueDetail extends IssueCard {
  projectId: string;
  number: number;
  description: string | null;
  reporter: { id: string; name: string };
  status: { id: string; name: string; category: StatusCategory };
  sprint: { id: string; name: string; state: SprintState } | null;
  createdAt: string;
}

export interface BoardColumn {
  status: WorkflowStatus;
  issues: IssueCard[];
}

export interface BoardView extends Board {
  activeSprint: { id: string; name: string; endDate: string | null } | null;
  transitions: Transition[];
  columns: BoardColumn[];
}

export type SprintState = "PLANNED" | "ACTIVE" | "COMPLETED";

export interface Sprint {
  id: string;
  projectId: string;
  name: string;
  goal: string | null;
  state: SprintState;
  startDate: string | null;
  endDate: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  _count?: { issues: number };
}

export interface AuditEntry {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  before: unknown;
  after: unknown;
  createdAt: string;
  /** null for changes made by the system, e.g. Stripe billing webhooks. */
  actor: { id: string; name: string } | null;
}

export interface IssueComment {
  id: string;
  issueId: string;
  /** Markdown source. */
  body: string;
  createdAt: string;
  updatedAt: string;
  editedAt: string | null;
  author: { id: string; name: string };
}

export interface Attachment {
  id: string;
  issueId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  status: "PENDING" | "READY";
  createdAt: string;
  confirmedAt: string | null;
  uploader: { id: string; name: string };
}

/** Where to send the file: a presigned S3 URL, or the API itself with the local storage driver. */
export interface UploadTarget {
  method: "PUT";
  url: string;
  headers: Record<string, string>;
  /** API path to call after the upload; null when the upload request already confirms it. */
  confirmUrl: string | null;
}

export interface ListResponse<T> {
  data: T[];
}

export type NotificationType = "ISSUE_ASSIGNED" | "COMMENT_ADDED" | "MENTIONED" | "SPRINT_STARTED" | "SPRINT_COMPLETED";

export interface AppNotification {
  id: string;
  type: NotificationType;
  issueId: string | null;
  sprintId: string | null;
  data: {
    actor?: { id: string; name: string } | null;
    issue?: { id: string; key: string; title: string; projectId: string };
    sprint?: { id: string; name: string; projectId: string };
    excerpt?: string;
  };
  readAt: string | null;
  createdAt: string;
}

export type WebhookEvent =
  | "issue.created"
  | "issue.updated"
  | "issue.moved"
  | "comment.created"
  | "sprint.started"
  | "sprint.completed"
  | "billing.subscription_updated"
  | "billing.payment_failed"
  | "billing.payment_succeeded";

export interface Webhook {
  id: string;
  url: string;
  events: WebhookEvent[];
  enabled: boolean;
  consecutiveFailures: number;
  /** Set when the endpoint was disabled automatically after repeated failures. */
  disabledReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WebhookDelivery {
  id: string;
  eventId: string | null;
  eventType: WebhookEvent | "ping";
  status: "PENDING" | "SUCCEEDED" | "FAILED";
  attempts: number;
  responseStatus: number | null;
  durationMs: number | null;
  error: string | null;
  lastAttemptAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

export interface SprintReportSummary {
  id: string;
  sprintId: string;
  projectId: string;
  sprintName: string;
  startedAt: string | null;
  completedAt: string;
  durationDays: number | null;
  /** Null for sprints started before the committed scope was recorded. */
  committedPoints: number | null;
  committedIssues: number | null;
  completedPoints: number;
  completedIssues: number;
  carriedOverPoints: number;
  carriedOverIssues: number;
  addedIssues: number | null;
  addedPoints: number | null;
  carriedOverTo: string | null;
  createdAt: string;
}

export interface SprintReportIssue {
  id: string;
  key: string;
  title: string;
  storyPoints: number | null;
  outcome: "COMPLETED" | "CARRIED_OVER";
  addedAfterStart: boolean | null;
}

export interface SprintReport extends SprintReportSummary {
  issues: SprintReportIssue[];
}

export interface WeeklySummary {
  id: string;
  periodStart: string;
  periodEnd: string;
  issuesCreated: number;
  issuesCompleted: number;
  commentsAdded: number;
  sprintsCompleted: number;
  activeMembers: number;
}

// --- billing ---
export type Plan = "FREE" | "PRO";
export type SubscriptionStatus =
  | "incomplete"
  | "incomplete_expired"
  | "trialing"
  | "active"
  | "past_due"
  | "canceled"
  | "unpaid"
  | "paused";

export interface Usage {
  current: number;
  /** null = unlimited */
  limit: number | null;
  overLimit: boolean;
  atLimit: boolean;
}

export interface PlanInfo {
  name: string;
  /** In the currency's main unit (rupees, dollars). */
  price: { amount: number; currency: "INR" | "USD" };
  limits: { maxProjects: number | null; maxMembers: number | null };
}

export type BillingProvider = "razorpay" | "stripe";

export interface BillingOverview {
  provider: BillingProvider;
  plan: Plan;
  status: SubscriptionStatus | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  billingConfigured: boolean;
  /** Stripe only: the hosted Customer Portal. */
  canOpenPortal: boolean;
  canCancel: boolean;
  usage: { projects: Usage; members: Usage };
  plans: Record<Plan, PlanInfo>;
}

/** What POST /billing/checkout returns: a hosted page (Stripe) or what Razorpay Checkout needs. */
export type CheckoutStart =
  | { kind: "redirect"; url: string }
  | {
      kind: "razorpay";
      keyId: string;
      subscriptionId: string;
      name: string;
      description: string;
      prefill: { name: string; email: string };
    };

/** What Razorpay Checkout returns after a successful payment, as the API expects it. */
export interface RazorpayPaymentResult {
  paymentId: string;
  subscriptionId: string;
  signature: string;
}

/** `details` of a 402 PLAN_LIMIT_REACHED error. */
export interface PlanLimitDetails {
  resource: "projects" | "members";
  limit: number;
  current: number;
  plan: Plan;
  upgradePath: string;
}
