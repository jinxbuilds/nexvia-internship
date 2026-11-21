import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useState, type KeyboardEvent } from "react";
import { ApiError, errorMessage } from "../api/client";
import type { BoardColumn, BoardView, IssueCard } from "../api/types";
import { Points, PriorityLabel, TypeBadge } from "../components/issueMeta";
import { Banner } from "../components/ui";
import { COLUMN_PREFIX, columnDroppableId, isTransitionAllowed, planMove } from "./moveLogic";
import { useMoveIssue } from "./useMoveIssue";

/**
 * Pointer drags target whatever is under the pointer, preferring a card over the
 * column that contains it. Keyboard drags (no pointer) fall back to closest corners.
 */
const collisionDetection: CollisionDetection = (args) => {
  const underPointer = pointerWithin(args);
  if (underPointer.length > 0) {
    const card = underPointer.find((c) => !String(c.id).startsWith(COLUMN_PREFIX));
    return [card ?? underPointer[0]!];
  }
  return closestCorners(args);
};

function rejectionMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 409) return `Move rejected: ${error.message}`;
  if (error instanceof ApiError && error.status === 403) return "Move rejected: you do not have permission to move issues.";
  return `Move failed: ${errorMessage(error)}`;
}

function CardBody({ issue }: { issue: IssueCard }) {
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-semibold text-slate-500">{issue.key}</span>
        <Points value={issue.storyPoints} />
      </div>
      <p className="mt-1 text-sm text-slate-800">{issue.title}</p>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <TypeBadge type={issue.type} />
          <PriorityLabel priority={issue.priority} />
        </span>
        {issue.assignee && (
          <span
            className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-100 text-[10px] font-semibold text-indigo-700"
            title={issue.assignee.name}
          >
            {issue.assignee.name
              .split(" ")
              .map((part) => part[0])
              .join("")
              .slice(0, 2)
              .toUpperCase()}
          </span>
        )}
      </div>
    </>
  );
}

function SortableCard({ issue, canMove, onOpen }: { issue: IssueCard; canMove: boolean; onOpen: (id: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: issue.id, disabled: !canMove });
  const style = { transform: CSS.Translate.toString(transform), transition };

  // Keyboard dragging starts only when the card itself is focused, so Enter on the
  // inner "open" button opens the issue instead of picking the card up.
  const onKeyDown = (e: KeyboardEvent<HTMLLIElement>) => {
    if (e.target === e.currentTarget) listeners?.onKeyDown?.(e);
  };

  return (
    <li
      ref={setNodeRef}
      style={style}
      data-issue-id={issue.id}
      className={`relative rounded-md bg-white p-3 shadow-sm ring-1 ring-slate-200 ${canMove ? "cursor-grab" : ""} ${isDragging ? "opacity-40" : ""}`}
      {...(canMove ? { ...attributes, ...listeners, onKeyDown, "aria-label": `${issue.key}: ${issue.title}` } : {})}
      onClick={() => onOpen(issue.id)}
    >
      <button type="button" className="sr-only focus:not-sr-only focus:text-xs focus:underline">
        Open {issue.key}
      </button>
      <CardBody issue={issue} />
    </li>
  );
}

function Column({
  column,
  canMove,
  dropState,
  onOpen,
}: {
  column: BoardColumn;
  canMove: boolean;
  dropState: "idle" | "allowed" | "blocked";
  onOpen: (id: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: columnDroppableId(column.status.id) });
  const tone =
    dropState === "blocked" ? "opacity-50" : dropState === "allowed" && isOver ? "ring-2 ring-indigo-400" : "";

  return (
    <section
      aria-label={column.status.name}
      data-status-id={column.status.id}
      className={`flex w-72 shrink-0 flex-col rounded-lg bg-slate-100 ${tone}`}
    >
      <header className="flex items-center justify-between px-3 py-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-600">{column.status.name}</h2>
        <span className="text-xs text-slate-500">
          {dropState === "blocked" ? "Not allowed" : column.issues.length}
        </span>
      </header>
      <SortableContext items={column.issues.map((i) => i.id)} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className="flex min-h-24 flex-1 flex-col gap-2 px-2 pb-3">
          {column.issues.map((issue) => (
            <SortableCard key={issue.id} issue={issue} canMove={canMove} onOpen={onOpen} />
          ))}
          {column.issues.length === 0 && <li className="py-6 text-center text-xs text-slate-400">No issues</li>}
        </ul>
      </SortableContext>
    </section>
  );
}

interface Props {
  slug: string;
  board: BoardView;
  canMove: boolean;
  onOpenIssue: (issueId: string) => void;
}

export function KanbanBoard({ slug, board, canMove, onOpenIssue }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const move = useMoveIssue(slug, board.id, (e) => setError(rejectionMessage(e)));
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const active = activeId ? board.columns.flatMap((c) => c.issues).find((i) => i.id === activeId) : undefined;

  const onDragStart = (event: DragStartEvent) => setActiveId(String(event.active.id));
  const onDragEnd = ({ active: dragged, over }: DragEndEvent) => {
    setActiveId(null);
    if (!over) return;
    const plan = planMove(board.columns, String(dragged.id), String(over.id));
    if (!plan) return;
    setError(null);
    move.mutate(plan);
  };

  return (
    <div>
      {error && (
        <div className="mb-3">
          <Banner onDismiss={() => setError(null)}>{error}</Banner>
        </div>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActiveId(null)}
      >
        <div className="flex gap-3 overflow-x-auto pb-4">
          {board.columns.map((column) => (
            <Column
              key={column.status.id}
              column={column}
              canMove={canMove}
              onOpen={onOpenIssue}
              dropState={
                !active
                  ? "idle"
                  : isTransitionAllowed(board.transitions, active.statusId, column.status.id)
                    ? "allowed"
                    : "blocked"
              }
            />
          ))}
        </div>
        <DragOverlay>
          {active && (
            <div data-drag-overlay className="w-68 rotate-1 rounded-md bg-white p-3 shadow-lg ring-1 ring-indigo-300">
              <CardBody issue={active} />
            </div>
          )}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
