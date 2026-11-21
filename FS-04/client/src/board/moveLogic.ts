import type { BoardColumn, Transition } from "../api/types";

export const COLUMN_PREFIX = "column:";
export const columnDroppableId = (statusId: string) => `${COLUMN_PREFIX}${statusId}`;

export interface PlannedMove {
  issueId: string;
  statusId: string;
  prevIssueId: string | null;
  nextIssueId: string | null;
  /** Board columns as they look after the move (used for the optimistic update). */
  columns: BoardColumn[];
}

/**
 * Works out where a dragged card lands. `overId` is either another card's id
 * or a column droppable id. Returns null when the drop changes nothing.
 *  - Same column: standard sortable reordering (the card takes the target's index).
 *  - Other column: the card is inserted before the card it was dropped on,
 *    or appended when dropped on the column itself.
 */
export function planMove(columns: BoardColumn[], activeId: string, overId: string): PlannedMove | null {
  const fromCol = columns.findIndex((c) => c.issues.some((i) => i.id === activeId));
  if (fromCol < 0) return null;
  const toCol = overId.startsWith(COLUMN_PREFIX)
    ? columns.findIndex((c) => columnDroppableId(c.status.id) === overId)
    : columns.findIndex((c) => c.issues.some((i) => i.id === overId));
  if (toCol < 0) return null;

  const source = columns[fromCol]!;
  const fromIndex = source.issues.findIndex((i) => i.id === activeId);
  const card = source.issues[fromIndex]!;
  let targetIssues: typeof source.issues;
  let toIndex: number;

  if (fromCol === toCol) {
    if (overId === activeId || overId.startsWith(COLUMN_PREFIX)) return null;
    toIndex = source.issues.findIndex((i) => i.id === overId);
    if (toIndex === fromIndex) return null;
    targetIssues = [...source.issues];
    targetIssues.splice(fromIndex, 1);
    targetIssues.splice(toIndex, 0, card);
  } else {
    const target = columns[toCol]!;
    toIndex = overId.startsWith(COLUMN_PREFIX) ? target.issues.length : target.issues.findIndex((i) => i.id === overId);
    targetIssues = [...target.issues];
    targetIssues.splice(toIndex, 0, { ...card, statusId: target.status.id });
  }

  const statusId = columns[toCol]!.status.id;
  const next = columns.map((col, index) => {
    if (index === toCol) return { ...col, issues: targetIssues };
    if (index === fromCol) return { ...col, issues: col.issues.filter((i) => i.id !== activeId) };
    return col;
  });

  return {
    issueId: activeId,
    statusId,
    prevIssueId: targetIssues[toIndex - 1]?.id ?? null,
    nextIssueId: targetIssues[toIndex + 1]?.id ?? null,
    columns: next,
  };
}

/** Whether the workflow allows moving from one status to another (a hint for the UI only). */
export function isTransitionAllowed(transitions: Transition[], fromStatusId: string, toStatusId: string): boolean {
  return fromStatusId === toStatusId || transitions.some((t) => t.fromStatusId === fromStatusId && t.toStatusId === toStatusId);
}
