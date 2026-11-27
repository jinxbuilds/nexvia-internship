import "@livekit/components-styles";
import { LiveKitRoom, VideoConference } from "@livekit/components-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DisconnectReason } from "livekit-client";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { isApiError } from "../api/client";
import { instructor, live } from "../api/endpoints";
import { Alert, Button, ErrorState, PageSpinner, errorMessage } from "../components/ui";
import { ClassPresence } from "./ClassPresence";

type Outcome = { kind: "left" } | { kind: "ended" } | { kind: "lost" };

/**
 * The live class room. The API issues the join token (and refuses anyone who may not join, or a
 * session that is not LIVE); LiveKit then enforces what the token allows: the instructor publishes
 * camera and microphone, students only watch and chat. Chat is LiveKit's built-in chat and is not
 * stored: it exists only while the room does.
 */
export function LiveRoomPage() {
  const { sessionId = "" } = useParams();
  const queryClient = useQueryClient();
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  // A token is single-purpose and short-lived: never cached, fetched again on every (re)join.
  const join = useQuery({
    queryKey: ["live", "token", sessionId],
    queryFn: () => live.join(sessionId),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    enabled: outcome === null,
  });

  const end = useMutation({ mutationFn: () => instructor.endLive(sessionId) });

  const rejoin = () => {
    setOutcome(null);
    void queryClient.invalidateQueries({ queryKey: ["live", "token", sessionId] });
  };

  if (outcome) return <AfterRoom outcome={outcome} onRejoin={rejoin} />;
  if (join.isPending) return <PageSpinner />;
  if (join.isError) return <CannotJoin error={join.error} onRetry={() => join.refetch()} />;

  const { token, url, role, title } = join.data;
  const isInstructor = role === "INSTRUCTOR";

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">{title}</h1>
        <div className="ml-auto flex gap-2">
          {isInstructor && (
            <Button
              variant="danger"
              busy={end.isPending}
              onClick={() => {
                if (window.confirm("End this class for everyone?")) end.mutate(undefined, { onSuccess: () => setOutcome({ kind: "ended" }) });
              }}
            >
              End class for everyone
            </Button>
          )}
        </div>
      </div>
      {end.isError && (
        <div className="mb-3">
          <Alert tone="error">{errorMessage(end.error)}</Alert>
        </div>
      )}
      <div data-lk-theme="default" style={{ height: "75vh" }}>
        <LiveKitRoom
          serverUrl={url}
          token={token}
          connect
          audio={isInstructor}
          video={isInstructor}
          onDisconnected={(reason) => {
            if (reason === DisconnectReason.ROOM_DELETED) setOutcome({ kind: "ended" });
            else if (reason === DisconnectReason.CLIENT_INITIATED) setOutcome({ kind: "left" });
            else setOutcome({ kind: "lost" });
          }}
          style={{ height: "100%" }}
        >
          {isInstructor && <ClassPresence />}
          <VideoConference />
        </LiveKitRoom>
      </div>
    </div>
  );
}

function CannotJoin({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  if (isApiError(error, "SESSION_NOT_LIVE")) {
    return (
      <Notice title={error.message}>
        <p>The class opens when the instructor starts it. Come back to the course page or your dashboard, where a Join button appears once it is live.</p>
      </Notice>
    );
  }
  if (isApiError(error, "NOT_IN_CLASS")) {
    return (
      <Notice title="You cannot join this class">
        <p>Live classes are open to the course&apos;s instructor and to students enrolled in the course.</p>
      </Notice>
    );
  }
  return <ErrorState error={error} onRetry={onRetry} title="Could not join the class" />;
}

function AfterRoom({ outcome, onRejoin }: { outcome: Outcome; onRejoin: () => void }) {
  if (outcome.kind === "ended") {
    return (
      <Notice title="This live class has ended">
        <p>Thanks for joining.</p>
      </Notice>
    );
  }
  return (
    <Notice title={outcome.kind === "left" ? "You left the class" : "You were disconnected"}>
      <p>{outcome.kind === "left" ? "You can rejoin while the class is still live." : "The connection to the class was lost. You can try to rejoin."}</p>
      <Button className="mt-4" onClick={onRejoin}>
        Rejoin
      </Button>
    </Notice>
  );
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto my-12 max-w-lg rounded-lg border border-slate-200 bg-white p-8 text-center shadow-sm">
      <h1 className="text-xl font-semibold">{title}</h1>
      <div className="mt-2 text-sm text-slate-600">{children}</div>
      <p className="mt-6">
        <Link to="/my-learning" className="text-sm font-medium text-indigo-700 hover:underline">
          Back to my learning
        </Link>
      </p>
    </div>
  );
}
