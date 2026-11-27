import { useRoomContext } from "@livekit/components-react";
import { RoomEvent, type RemoteParticipant } from "livekit-client";
import { useEffect, useState } from "react";

const NOTICE_MS = 6000;

interface Notice {
  id: number;
  text: string;
}

const nameOf = (p: Pick<RemoteParticipant, "name" | "identity">) => p.name || p.identity;

/**
 * For the instructor: who is in the class right now, and a short notice when someone joins or leaves.
 * Students only watch and chat, so they have no video tile; without this the instructor could not
 * tell who is attending. Must be rendered inside a LiveKitRoom.
 */
export function ClassPresence() {
  const room = useRoomContext();
  const [attendees, setAttendees] = useState<{ identity: string; name: string }[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);

  useEffect(() => {
    const snapshot = () => setAttendees(Array.from(room.remoteParticipants.values(), (p) => ({ identity: p.identity, name: nameOf(p) })));
    let counter = 0;
    const announce = (text: string) => {
      const id = counter++;
      setNotices((n) => [...n, { id, text }]);
      setTimeout(() => setNotices((n) => n.filter((x) => x.id !== id)), NOTICE_MS);
    };
    const joined = (p: RemoteParticipant) => {
      snapshot();
      announce(`${nameOf(p)} joined the class`);
    };
    const left = (p: RemoteParticipant) => {
      snapshot();
      announce(`${nameOf(p)} left the class`);
    };

    snapshot();
    room.on(RoomEvent.ParticipantConnected, joined);
    room.on(RoomEvent.ParticipantDisconnected, left);
    return () => {
      room.off(RoomEvent.ParticipantConnected, joined);
      room.off(RoomEvent.ParticipantDisconnected, left);
    };
  }, [room]);

  return (
    <>
      <p className="mb-2 text-sm text-slate-600" data-testid="attendees">
        {attendees.length === 0 ? "No students in the class yet." : `In class (${attendees.length}): ${attendees.map((a) => a.name).join(", ")}`}
      </p>
      <div role="status" aria-live="polite" className="pointer-events-none fixed top-4 right-4 z-50 space-y-2">
        {notices.map((n) => (
          <div key={n.id} className="rounded-md bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">
            {n.text}
          </div>
        ))}
      </div>
    </>
  );
}
