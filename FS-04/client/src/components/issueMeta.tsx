import type { IssuePriority, IssueType } from "../api/types";
import { Badge } from "./ui";

export const ISSUE_TYPES: IssueType[] = ["STORY", "TASK", "BUG", "EPIC"];
export const PRIORITIES: IssuePriority[] = ["HIGHEST", "HIGH", "MEDIUM", "LOW", "LOWEST"];

const typeStyles: Record<IssueType, string> = {
  STORY: "bg-emerald-100 text-emerald-800",
  TASK: "bg-sky-100 text-sky-800",
  BUG: "bg-red-100 text-red-800",
  EPIC: "bg-violet-100 text-violet-800",
};

const priorityStyles: Record<IssuePriority, string> = {
  HIGHEST: "text-red-700",
  HIGH: "text-orange-600",
  MEDIUM: "text-amber-600",
  LOW: "text-slate-500",
  LOWEST: "text-slate-400",
};

const label = (v: string) => v.charAt(0) + v.slice(1).toLowerCase();

export function TypeBadge({ type }: { type: IssueType }) {
  return <Badge className={typeStyles[type]}>{label(type)}</Badge>;
}

export function PriorityLabel({ priority }: { priority: IssuePriority }) {
  return <span className={`text-xs font-medium ${priorityStyles[priority]}`}>{label(priority)}</span>;
}

export function Points({ value }: { value: number | null }) {
  if (value === null) return null;
  return (
    <span className="rounded-full bg-slate-100 px-1.5 text-xs text-slate-600" title="Story points">
      {value}
    </span>
  );
}

export { label as titleCase };
