import { Link } from "react-router";
import { EmptyState } from "./ui";

export function NotFoundPage() {
  return (
    <EmptyState title="Page not found">
      <Link to="/" className="font-medium text-indigo-700 hover:underline">
        Back to the course catalog
      </Link>
    </EmptyState>
  );
}
