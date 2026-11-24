import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Navigate } from "react-router";
import { z } from "zod";
import { errorMessage } from "../api/client";
import { keys, webhookApi } from "../api/endpoints";
import type { Webhook, WebhookDelivery, WebhookEvent } from "../api/types";
import { Badge, Banner, Button, EmptyState, ErrorState, Field, inputClass, Modal, PageHeader, Spinner } from "../components/ui";
import { useWorkspace } from "../workspace/WorkspaceContext";

// While a delivery is still being retried, the log refreshes itself; otherwise it does not poll.
const PENDING_REFRESH_MS = 5_000;

const createSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1, "URL is required")
    .pipe(z.url({ protocol: /^https?$/, error: "Enter a full http:// or https:// URL" })),
  events: z.array(z.string()).min(1, "Choose at least one event"),
});
type CreateValues = z.infer<typeof createSchema>;

const formatDateTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "—";

function SecretDialog({ secret, onClose }: { secret: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Modal title="Signing secret" onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p>
          Copy this secret now. It is shown <strong>only once</strong>; if you lose it, rotate the secret to get a new one.
        </p>
        <Field label="Secret">
          {(id) => <input id={id} readOnly className={`${inputClass} font-mono`} value={secret} onFocus={(e) => e.target.select()} />}
        </Field>
        <p className="text-xs text-slate-500">
          Every request carries <code>X-Timestamp</code> and <code>X-Signature: sha256=&lt;hex&gt;</code>, the HMAC-SHA256 of{" "}
          <code>timestamp + "." + body</code> with this secret.
        </p>
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() =>
              void navigator.clipboard?.writeText(secret).then(
                () => setCopied(true),
                () => setCopied(false),
              )
            }
          >
            {copied ? "Copied" : "Copy"}
          </Button>
          <Button onClick={onClose}>I have saved it</Button>
        </div>
      </div>
    </Modal>
  );
}

function DeliveryStatus({ delivery }: { delivery: WebhookDelivery }) {
  const styles = {
    SUCCEEDED: "bg-emerald-100 text-emerald-800",
    FAILED: "bg-red-100 text-red-800",
    PENDING: "bg-amber-100 text-amber-800",
  } as const;
  const label = { SUCCEEDED: "Succeeded", FAILED: "Failed", PENDING: "Retrying" }[delivery.status];
  return <Badge className={styles[delivery.status]}>{delivery.status === "PENDING" && delivery.attempts === 0 ? "Queued" : label}</Badge>;
}

function DeliveryLog({ webhookId }: { webhookId: string }) {
  const { slug } = useWorkspace();
  const log = useQuery({
    queryKey: keys.deliveries(slug, webhookId),
    queryFn: () => webhookApi.deliveries(slug, webhookId),
    refetchInterval: (query) => (query.state.data?.data.some((d) => d.status === "PENDING") ? PENDING_REFRESH_MS : false),
  });
  if (log.isPending) return <Spinner label="Loading deliveries…" />;
  if (log.error) return <ErrorState error={log.error} onRetry={() => void log.refetch()} />;
  if (log.data.data.length === 0) return <p className="px-3 py-2 text-sm text-slate-500">No deliveries yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm" aria-label="Deliveries">
        <thead className="text-xs uppercase text-slate-500">
          <tr>
            <th className="px-3 py-2 font-medium">Event</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">HTTP</th>
            <th className="px-3 py-2 font-medium">Attempts</th>
            <th className="px-3 py-2 font-medium">Duration</th>
            <th className="px-3 py-2 font-medium">Last attempt</th>
            <th className="px-3 py-2 font-medium">Error</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {log.data.data.map((d) => (
            <tr key={d.id}>
              <td className="px-3 py-2 font-mono text-xs">{d.eventType}</td>
              <td className="px-3 py-2">
                <DeliveryStatus delivery={d} />
              </td>
              <td className="px-3 py-2">{d.responseStatus ?? "—"}</td>
              <td className="px-3 py-2">{d.attempts}</td>
              <td className="px-3 py-2">{d.durationMs === null ? "—" : `${d.durationMs} ms`}</td>
              <td className="px-3 py-2 whitespace-nowrap">{formatDateTime(d.lastAttemptAt)}</td>
              <td className="max-w-xs truncate px-3 py-2 text-xs text-red-700" title={d.error ?? undefined}>
                {d.error ?? ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function WebhookItem({ webhook, onSecret, onError }: { webhook: Webhook; onSecret: (s: string) => void; onError: (e: unknown) => void }) {
  const { slug } = useWorkspace();
  const queryClient = useQueryClient();
  const [showLog, setShowLog] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: keys.webhooks(slug) });

  const toggle = useMutation({
    mutationFn: () => webhookApi.update(slug, webhook.id, { enabled: !webhook.enabled }),
    onSuccess: refresh,
    onError,
  });
  const remove = useMutation({ mutationFn: () => webhookApi.remove(slug, webhook.id), onSuccess: refresh, onError });
  const rotate = useMutation({
    mutationFn: () => webhookApi.rotateSecret(slug, webhook.id),
    onSuccess: (r) => onSecret(r.secret),
    onError,
  });
  const ping = useMutation({
    mutationFn: () => webhookApi.ping(slug, webhook.id),
    onSuccess: async () => {
      setShowLog(true);
      await queryClient.invalidateQueries({ queryKey: keys.deliveries(slug, webhook.id) });
    },
    onError,
  });

  return (
    <li className="rounded-lg bg-white ring-1 ring-slate-200">
      <div className="space-y-2 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-mono text-sm" title={webhook.url}>
              {webhook.url}
            </p>
            <div className="mt-1 flex flex-wrap gap-1">
              {webhook.events.map((e) => (
                <Badge key={e}>{e}</Badge>
              ))}
            </div>
          </div>
          <Badge className={webhook.enabled ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}>
            {webhook.enabled ? "Enabled" : "Disabled"}
          </Badge>
        </div>
        {webhook.disabledReason && (
          <Banner>
            {webhook.disabledReason}. Fix the endpoint, then enable it again to resume deliveries.
          </Banner>
        )}
        {webhook.enabled && webhook.consecutiveFailures > 0 && (
          <p className="text-xs text-amber-700">
            {webhook.consecutiveFailures} failed {webhook.consecutiveFailures === 1 ? "delivery" : "deliveries"} in a row; it is
            disabled after 5.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={ping.isPending} onClick={() => ping.mutate()}>
            {ping.isPending ? "Sending…" : "Send test ping"}
          </Button>
          <Button variant="secondary" disabled={toggle.isPending} onClick={() => toggle.mutate()}>
            {webhook.enabled ? "Disable" : "Enable"}
          </Button>
          <Button
            variant="secondary"
            disabled={rotate.isPending}
            onClick={() => window.confirm("Rotate the signing secret? The current secret stops working at once.") && rotate.mutate()}
          >
            Rotate secret
          </Button>
          <Button variant="ghost" aria-expanded={showLog} onClick={() => setShowLog((s) => !s)}>
            {showLog ? "Hide deliveries" : "Show deliveries"}
          </Button>
          <Button
            variant="danger"
            className="ml-auto"
            disabled={remove.isPending}
            onClick={() => window.confirm(`Delete the webhook for ${webhook.url}? Its delivery log is deleted too.`) && remove.mutate()}
          >
            Delete
          </Button>
        </div>
      </div>
      {showLog && (
        <div className="border-t border-slate-200">
          <DeliveryLog webhookId={webhook.id} />
        </div>
      )}
    </li>
  );
}

export function WebhooksPage() {
  const { slug, can } = useWorkspace();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const allowed = can("webhook:manage");
  const webhooks = useQuery({ queryKey: keys.webhooks(slug), queryFn: () => webhookApi.list(slug), enabled: allowed });
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CreateValues>({ resolver: zodResolver(createSchema), defaultValues: { url: "", events: [] } });

  const create = useMutation({
    mutationFn: (v: CreateValues) => webhookApi.create(slug, { url: v.url, events: v.events as WebhookEvent[] }),
    onSuccess: async (created) => {
      setError(null);
      reset({ url: "", events: [] });
      setSecret(created.secret);
      await queryClient.invalidateQueries({ queryKey: keys.webhooks(slug) });
    },
    onError: (e) => setError(errorMessage(e)),
  });

  if (!allowed) return <Navigate to={`/w/${slug}`} replace />;

  return (
    <div className="max-w-5xl">
      <PageHeader title="Webhooks" />
      <p className="mb-4 text-sm text-slate-600">
        Workspace events are sent as signed JSON <code>POST</code> requests. Failed deliveries are retried up to 5 times with
        increasing delays; an endpoint that fails 5 deliveries in a row is disabled. Only public addresses are allowed.
      </p>
      {error && (
        <div className="mb-3">
          <Banner onDismiss={() => setError(null)}>{error}</Banner>
        </div>
      )}

      {webhooks.isPending && <Spinner />}
      {webhooks.error && <ErrorState error={webhooks.error} onRetry={() => void webhooks.refetch()} />}
      {webhooks.data && (
        <>
          <form
            onSubmit={handleSubmit((v) => create.mutate(v))}
            className="mb-6 space-y-3 rounded-lg bg-white p-4 ring-1 ring-slate-200"
            noValidate
            aria-label="Add webhook"
          >
            <Field label="Endpoint URL" error={errors.url?.message} hint="HTTPS is required in production.">
              {(id) => <input id={id} type="url" className={inputClass} placeholder="https://example.com/hooks/fs04" {...register("url")} />}
            </Field>
            <fieldset>
              <legend className="text-sm font-medium text-slate-700">Events</legend>
              <div className="mt-1 grid gap-1 sm:grid-cols-3">
                {webhooks.data.events.map((event) => (
                  <label key={event} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" value={event} {...register("events")} />
                    <span className="font-mono text-xs">{event}</span>
                  </label>
                ))}
              </div>
              {errors.events && (
                <p className="mt-1 text-xs text-red-600" role="alert">
                  {errors.events.message}
                </p>
              )}
            </fieldset>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? "Adding…" : "Add webhook"}
            </Button>
          </form>

          {webhooks.data.data.length === 0 ? (
            <EmptyState title="No webhooks yet">Add an endpoint above to receive workspace events.</EmptyState>
          ) : (
            <ul className="space-y-3" aria-label="Webhooks">
              {webhooks.data.data.map((webhook) => (
                <WebhookItem key={webhook.id} webhook={webhook} onSecret={setSecret} onError={(e) => setError(errorMessage(e))} />
              ))}
            </ul>
          )}
        </>
      )}

      {secret && <SecretDialog secret={secret} onClose={() => setSecret(null)} />}
    </div>
  );
}
