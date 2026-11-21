import Markdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import { EmptyState } from "../components/ui";

/** Instructor-written Markdown; raw HTML is not rendered and links/images are sanitised. */
export function TextLesson({ content }: { content: string | null }) {
  if (!content?.trim()) return <EmptyState title="This lesson has no content yet" />;
  return (
    <article className="lesson-markdown max-w-none rounded-lg border border-slate-200 bg-white p-6">
      <Markdown rehypePlugins={[rehypeSanitize]}>{content}</Markdown>
    </article>
  );
}
