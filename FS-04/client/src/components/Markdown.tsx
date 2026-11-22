import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";

/**
 * Renders user-written Markdown safely:
 *  - raw HTML in the source is not rendered (react-markdown escapes it; no rehype-raw);
 *  - rehype-sanitize strips anything outside GitHub's allow-list as a second layer;
 *  - unsafe URLs (javascript:, data:, …) are removed by react-markdown's URL transform;
 *  - images are never loaded: `![alt](url)` becomes a plain link, so a comment cannot
 *    make every reader's browser request a third-party URL (tracking pixels).
 */
const components: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-indigo-600 underline">
      {children}
    </a>
  ),
  img: ({ src, alt }) => {
    const url = typeof src === "string" ? defaultUrlTransform(src) : "";
    const label = alt || url || "image";
    if (!url) return <span>{label}</span>;
    return (
      <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="text-indigo-600 underline">
        {label}
      </a>
    );
  },
};

export function Markdown({ source }: { source: string }) {
  return (
    <div className="markdown space-y-2 break-words text-sm text-slate-800">
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]} components={components}>
        {source}
      </ReactMarkdown>
    </div>
  );
}
