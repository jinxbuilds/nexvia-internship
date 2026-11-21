import { useMutation, useQueryClient } from "@tanstack/react-query";
import { issueApi, keys } from "../api/endpoints";
import type { BoardView } from "../api/types";
import type { PlannedMove } from "./moveLogic";

/**
 * Moves an issue on the board with an optimistic update: the card jumps to its new
 * place immediately, and if the server rejects the move (409 illegal transition,
 * 403, network error…) the previous board state is restored.
 */
export function useMoveIssue(slug: string, boardId: string, onRejected: (error: unknown) => void) {
  const queryClient = useQueryClient();
  const boardKey = keys.board(slug, boardId);

  return useMutation({
    mutationFn: (move: PlannedMove) =>
      issueApi.move(slug, move.issueId, {
        statusId: move.statusId,
        prevIssueId: move.prevIssueId,
        nextIssueId: move.nextIssueId,
      }),
    onMutate: async (move) => {
      await queryClient.cancelQueries({ queryKey: boardKey });
      const previous = queryClient.getQueryData<BoardView>(boardKey);
      if (previous) queryClient.setQueryData<BoardView>(boardKey, { ...previous, columns: move.columns });
      return { previous };
    },
    onError: (error, _move, context) => {
      if (context?.previous) queryClient.setQueryData(boardKey, context.previous);
      onRejected(error);
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: boardKey }),
        queryClient.invalidateQueries({ queryKey: keys.issuesAll(slug) }),
      ]),
  });
}
