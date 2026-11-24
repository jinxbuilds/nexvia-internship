import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { errorMessage } from "../api/client";
import { keys, projectApi } from "../api/endpoints";
import { KanbanBoard } from "../board/KanbanBoard";
import { IssueDialog } from "../components/IssueDialog";
import { Banner, Button, EmptyState, ErrorState, formatDate, PageHeader, Spinner } from "../components/ui";
import { useWorkspace } from "../workspace/WorkspaceContext";

type DialogState = { mode: "create" } | { mode: "edit"; issueId: string } | null;

export function BoardPage() {
  const { projectId = "" } = useParams();
  const { slug, can } = useWorkspace();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<DialogState>(null);
  // A link such as a notification can open one issue with ?issue=<id>.
  const linkedIssueId = params.get("issue");
  const openDialog: DialogState = dialog ?? (linkedIssueId ? { mode: "edit", issueId: linkedIssueId } : null);
  const closeDialog = () => {
    setDialog(null);
    if (linkedIssueId) {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("issue");
          return next;
        },
        { replace: true },
      );
    }
  };

  const project = useQuery({ queryKey: keys.project(slug, projectId), queryFn: () => projectApi.get(slug, projectId) });
  const boards = useQuery({ queryKey: keys.boards(slug, projectId), queryFn: () => projectApi.boards(slug, projectId) });
  const boardList = boards.data?.data ?? [];
  const boardId = params.get("board") ?? boardList[0]?.id;
  const board = useQuery({
    queryKey: keys.board(slug, boardId ?? ""),
    queryFn: () => projectApi.board(slug, boardId!),
    enabled: Boolean(boardId),
  });

  const addKanban = useMutation({
    mutationFn: () => projectApi.createBoard(slug, projectId, { name: "Kanban", kind: "KANBAN" }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: keys.boards(slug, projectId) });
      setParams({ board: created.id });
    },
  });

  const loadError = project.error ?? boards.error ?? board.error;
  const retry = () => {
    void project.refetch();
    void boards.refetch();
    void board.refetch();
  };

  return (
    <div>
      <PageHeader
        title={
          project.data ? (
            <>
              <span className="text-indigo-600">{project.data.key}</span> {project.data.name}
            </>
          ) : (
            "Board"
          )
        }
      >
        {boardList.length > 1 && (
          <select
            aria-label="Board"
            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm"
            value={boardId}
            onChange={(e) => setParams({ board: e.target.value })}
          >
            {boardList.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.kind.toLowerCase()})
              </option>
            ))}
          </select>
        )}
        {can("workflow:write") && (
          <Link
            to={`/w/${slug}/p/${projectId}/settings/workflow`}
            className="rounded-md px-3 py-1.5 text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50"
          >
            Edit workflow
          </Link>
        )}
        {can("board:write") && boards.data && !boardList.some((b) => b.kind === "KANBAN") && (
          <Button variant="secondary" disabled={addKanban.isPending} onClick={() => addKanban.mutate()}>
            Add Kanban board
          </Button>
        )}
        {can("issue:write") && <Button onClick={() => setDialog({ mode: "create" })}>Create issue</Button>}
      </PageHeader>

      {addKanban.error && (
        <div className="mb-3">
          <Banner>{errorMessage(addKanban.error)}</Banner>
        </div>
      )}
      {loadError ? (
        <ErrorState error={loadError} onRetry={retry} />
      ) : boards.data && boardList.length === 0 ? (
        <EmptyState title="This project has no boards" />
      ) : !board.data ? (
        <Spinner />
      ) : board.data.kind === "SCRUM" && !board.data.activeSprint ? (
        <EmptyState title="No active sprint">
          This scrum board shows the active sprint.{" "}
          <Link to={`/w/${slug}/p/${projectId}/backlog`} className="font-medium text-indigo-600 hover:underline">
            Plan and start a sprint in the backlog
          </Link>
          .
        </EmptyState>
      ) : (
        <>
          {board.data.activeSprint && (
            <p className="mb-3 text-sm text-slate-600">
              <span className="font-medium text-slate-800">{board.data.activeSprint.name}</span>
              {board.data.activeSprint.endDate && <> · ends {formatDate(board.data.activeSprint.endDate)}</>}
            </p>
          )}
          {!can("issue:write") && (
            <p className="mb-3 text-sm text-slate-500">You have read-only access: cards cannot be moved.</p>
          )}
          <KanbanBoard
            slug={slug}
            board={board.data}
            canMove={can("issue:write")}
            onOpenIssue={(issueId) => setDialog({ mode: "edit", issueId })}
          />
        </>
      )}

      {openDialog && (
        <IssueDialog
          projectId={projectId}
          issueId={openDialog.mode === "edit" ? openDialog.issueId : undefined}
          defaultSprintId={board.data?.kind === "SCRUM" ? (board.data.activeSprint?.id ?? null) : null}
          onClose={closeDialog}
        />
      )}
    </div>
  );
}
