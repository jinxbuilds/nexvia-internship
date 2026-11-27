import { Link } from "react-router";
import type { LiveSession } from "../api/types";
import { Badge, Card } from "../components/ui";

/** Lists of open sessions refresh themselves, so "Join live class" appears when the instructor starts. */
export const LIVE_REFRESH_MS = 30_000;

export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Upcoming and live sessions as a student sees them. */
export function LiveSessionList({ sessions, showCourse = false }: { sessions: LiveSession[]; showCourse?: boolean }) {
  return (
    <ul className="space-y-3">
      {sessions.map((s) => (
        <li key={s.id}>
          <Card className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{s.title}</p>
              <p className="text-sm text-slate-600">
                {showCourse && <>{s.course.title} · </>}
                {s.status === "LIVE" ? "Live now" : formatDateTime(s.scheduledAt)}
              </p>
            </div>
            {s.status === "LIVE" ? (
              <>
                <Badge className="bg-red-100 text-red-800">Live</Badge>
                <Link to={`/live/${s.id}`} className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700">
                  Join live class
                </Link>
              </>
            ) : (
              <Badge className="bg-sky-100 text-sky-800">Scheduled</Badge>
            )}
          </Card>
        </li>
      ))}
    </ul>
  );
}
