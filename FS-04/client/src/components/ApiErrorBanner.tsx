import { Link } from "react-router";
import { ApiError, errorMessage } from "../api/client";
import type { PlanLimitDetails } from "../api/types";
import { Banner } from "./ui";

/** Error banner that adds a link to the Billing page when the server answers 402 PLAN_LIMIT_REACHED. */
export function ApiErrorBanner({ error, onDismiss }: { error: unknown; onDismiss?: () => void }) {
  const limit = error instanceof ApiError && error.code === "PLAN_LIMIT_REACHED" ? (error.details as PlanLimitDetails | undefined) : undefined;
  return (
    <Banner onDismiss={onDismiss}>
      {errorMessage(error)}
      {limit?.upgradePath && (
        <>
          {" "}
          <Link to={limit.upgradePath} className="font-medium underline">
            See plans and usage
          </Link>
        </>
      )}
    </Banner>
  );
}
