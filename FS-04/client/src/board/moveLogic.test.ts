import { describe, expect, it } from "vitest";
import { boardView, STATUS } from "../test/utils";
import { columnDroppableId, isTransitionAllowed, planMove } from "./moveLogic";

const ids = (columns: ReturnType<typeof boardView>["columns"]) => columns.map((c) => c.issues.map((i) => i.key));

describe("planMove", () => {
  it("reorders within a column and reports the new neighbours", () => {
    const board = boardView();
    const plan = planMove(board.columns, "i-2", "i-1")!; // WEB-2 onto WEB-1 -> top
    expect(plan).toMatchObject({ statusId: STATUS.todo.id, prevIssueId: null, nextIssueId: "i-1" });
    expect(ids(plan.columns)).toEqual([["WEB-2", "WEB-1"], ["WEB-3"], []]);
  });

  it("inserts before the target card when moving to another column", () => {
    const plan = planMove(boardView().columns, "i-1", "i-3")!;
    expect(plan).toMatchObject({ statusId: STATUS.progress.id, prevIssueId: null, nextIssueId: "i-3" });
    expect(ids(plan.columns)).toEqual([["WEB-2"], ["WEB-1", "WEB-3"], []]);
    expect(plan.columns[1]!.issues[0]!.statusId).toBe(STATUS.progress.id);
  });

  it("appends when dropped on a column", () => {
    const plan = planMove(boardView().columns, "i-1", columnDroppableId(STATUS.progress.id))!;
    expect(plan).toMatchObject({ prevIssueId: "i-3", nextIssueId: null });
    expect(ids(plan.columns)).toEqual([["WEB-2"], ["WEB-3", "WEB-1"], []]);
  });

  it("returns null when nothing changes", () => {
    const columns = boardView().columns;
    expect(planMove(columns, "i-1", "i-1")).toBeNull();
    expect(planMove(columns, "i-1", columnDroppableId(STATUS.todo.id))).toBeNull();
    expect(planMove(columns, "missing", "i-1")).toBeNull();
  });

  it("does not mutate the original columns", () => {
    const board = boardView();
    const before = JSON.stringify(board.columns);
    planMove(board.columns, "i-1", "i-3");
    expect(JSON.stringify(board.columns)).toBe(before);
  });
});

describe("isTransitionAllowed", () => {
  it("follows the workflow's transitions", () => {
    const { transitions } = boardView();
    expect(isTransitionAllowed(transitions, STATUS.todo.id, STATUS.progress.id)).toBe(true);
    expect(isTransitionAllowed(transitions, STATUS.todo.id, STATUS.done.id)).toBe(false);
    expect(isTransitionAllowed(transitions, STATUS.todo.id, STATUS.todo.id)).toBe(true);
  });
});
