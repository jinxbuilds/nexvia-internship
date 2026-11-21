import type { LessonType } from "../api/types";
import { lessonTypeLabel } from "../lib/format";

const paths: Record<LessonType, string> = {
  VIDEO: "M8 5v14l11-7z",
  TEXT: "M6 4h9l3 3v13H6zM9 9h6M9 13h6M9 17h4",
  QUIZ: "M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
};

export function LessonIcon({ type }: { type: LessonType }) {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-slate-500" fill={type === "VIDEO" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" role="img" aria-label={lessonTypeLabel[type]}>
      <path d={paths[type]} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
