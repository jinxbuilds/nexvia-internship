import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { admin } from "../api/endpoints";
import type { AdminPayoutRow, PayoutStatus } from "../api/types";
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Input, PageHeader, PageSpinner, Select, errorMessage } from "../components/ui";
import { formatDate, formatMoney } from "../lib/format";

const statusLabel: Record<PayoutStatus, string> = { PENDING: "Pending", HELD: "On hold", PAID: "Paid" };
const statusTone: Record<PayoutStatus, string> = {
  PENDING: "bg-amber-100 text-amber-800",
  HELD: "bg-slate-200 text-slate-700",
  PAID: "bg-emerald-100 text-emerald-800",
};

export function AdminPayoutsPage() {
  const queryClient = useQueryClient();
  const payouts = useQuery({ queryKey: ["admin", "payouts"], queryFn: admin.payouts });
  const [filter, setFilter] = useState<PayoutStatus | "ALL">("ALL");

  if (payouts.isPending) return <PageSpinner />;
  if (payouts.isError) return <ErrorState error={payouts.error} onRetry={() => payouts.refetch()} />;

  const { totals, instructors, data } = payouts.data;
  const rows = filter === "ALL" ? data : data.filter((r) => r.status === filter);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin", "payouts"] });
    void queryClient.invalidateQueries({ queryKey: ["revenue"] });
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Payouts" />
      <Alert tone="info">
        This is a ledger of manual payouts. Pay instructors outside the app (bank transfer, UPI), then record the reference here. No money moves
        through this app.
      </Alert>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Total label="Instructor share (earned)" cents={totals.earnedCents} />
        <Total label="Pending" cents={totals.pendingCents} />
        <Total label="On hold" cents={totals.heldCents} />
        <Total label="Paid out" cents={totals.paidCents} />
      </div>

      <Card className="overflow-x-auto">
        <h2 className="mb-3 font-semibold">By instructor</h2>
        {instructors.length === 0 ? (
          <p className="text-sm text-slate-600">No paid sales yet.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2 pr-4 font-medium">Instructor</th>
                <th className="py-2 pr-4 text-right font-medium">Earned</th>
                <th className="py-2 pr-4 text-right font-medium">Pending</th>
                <th className="py-2 pr-4 text-right font-medium">On hold</th>
                <th className="py-2 text-right font-medium">Paid out</th>
              </tr>
            </thead>
            <tbody>
              {instructors.map((i) => (
                <tr key={i.instructorId} className="border-b border-slate-100 last:border-0">
                  <td className="py-2 pr-4">
                    <span className="font-medium">{i.name}</span> <span className="text-slate-500">{i.email}</span>
                  </td>
                  <td className="py-2 pr-4 text-right">{formatMoney(i.earnedCents)}</td>
                  <td className="py-2 pr-4 text-right">{formatMoney(i.pendingCents)}</td>
                  <td className="py-2 pr-4 text-right">{formatMoney(i.heldCents)}</td>
                  <td className="py-2 text-right">{formatMoney(i.paidCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card className="overflow-x-auto">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">All payouts</h2>
          <div className="w-40">
            <Select aria-label="Filter by status" value={filter} onChange={(e) => setFilter(e.target.value as PayoutStatus | "ALL")}>
              <option value="ALL">All statuses</option>
              <option value="PENDING">Pending</option>
              <option value="HELD">On hold</option>
              <option value="PAID">Paid</option>
            </Select>
          </div>
        </div>
        {rows.length === 0 ? (
          <EmptyState title="No payouts">Each paid course sale adds one payout for the instructor's share.</EmptyState>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2 pr-4 font-medium">Instructor</th>
                <th className="py-2 pr-4 font-medium">Course</th>
                <th className="py-2 pr-4 text-right font-medium">Amount</th>
                <th className="py-2 pr-4 font-medium">Status</th>
                <th className="py-2 pr-4 font-medium">Reference / note</th>
                <th className="py-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <PayoutRowView key={r.id} row={r} onChanged={refresh} />
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function Total({ label, cents }: { label: string; cents: number }) {
  return (
    <Card>
      <p className="text-sm text-slate-600">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-slate-900">{formatMoney(cents)}</p>
    </Card>
  );
}

function PayoutRowView({ row, onChanged }: { row: AdminPayoutRow; onChanged: () => void }) {
  const [paying, setPaying] = useState(false);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");

  const act = useMutation({
    mutationFn: (action: "hold" | "release" | "pay") => {
      if (action === "hold") return admin.holdPayout(row.id);
      if (action === "release") return admin.releasePayout(row.id);
      return admin.payPayout(row.id, { reference: reference.trim(), note: note.trim() || undefined });
    },
    onSuccess: () => {
      setPaying(false);
      onChanged();
    },
  });

  return (
    <>
      <tr className="border-b border-slate-100 align-top last:border-0">
        <td className="py-2 pr-4">{row.instructor?.name ?? "—"}</td>
        <td className="py-2 pr-4 font-medium">{row.course.title}</td>
        <td className="py-2 pr-4 text-right">{formatMoney(row.amountCents)}</td>
        <td className="py-2 pr-4">
          <Badge className={statusTone[row.status]}>{statusLabel[row.status]}</Badge>
        </td>
        <td className="py-2 pr-4 text-slate-600">
          {row.reference && <div>Ref {row.reference}</div>}
          {row.note && <div>{row.note}</div>}
          {row.status === "PAID" && row.paidAt && (
            <div className="text-xs text-slate-500">
              Paid {formatDate(row.paidAt)}
              {row.updatedBy ? ` by ${row.updatedBy}` : ""}
            </div>
          )}
        </td>
        <td className="py-2">
          {row.status === "PAID" ? (
            <span className="text-slate-500">Final</span>
          ) : (
            <div className="flex flex-wrap gap-2">
              {row.status === "PENDING" ? (
                <Button variant="secondary" busy={act.isPending} onClick={() => act.mutate("hold")}>
                  Hold
                </Button>
              ) : (
                <Button variant="secondary" busy={act.isPending} onClick={() => act.mutate("release")}>
                  Release
                </Button>
              )}
              <Button disabled={act.isPending} onClick={() => setPaying((v) => !v)}>
                Mark paid
              </Button>
            </div>
          )}
        </td>
      </tr>
      {paying && (
        <tr className="border-b border-slate-100">
          <td colSpan={6} className="pb-3">
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                act.mutate("pay");
              }}
            >
              <Field label="Payment reference">
                <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UTR or transfer id" required maxLength={120} />
              </Field>
              <Field label="Note (optional)">
                <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
              </Field>
              <Button type="submit" busy={act.isPending} disabled={reference.trim() === ""}>
                Confirm paid
              </Button>
            </form>
          </td>
        </tr>
      )}
      {act.isError && (
        <tr>
          <td colSpan={6} className="pb-2">
            <Alert tone="error">{errorMessage(act.error)}</Alert>
          </td>
        </tr>
      )}
    </>
  );
}
