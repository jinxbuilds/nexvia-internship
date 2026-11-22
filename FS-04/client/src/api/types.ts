// Response shapes of the FS-04 API (see FS-04/server/src/modules/*/ *.service.ts).

export type Role = "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";

export type Permission =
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
  | "audit:read";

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
  actor: { id: string; name: string };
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
