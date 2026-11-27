import { useQuery } from "@tanstack/react-query";
import { BarElement, CategoryScale, Chart as ChartJS, Legend, LinearScale, Tooltip, type ChartOptions } from "chart.js";
import { Bar } from "react-chartjs-2";
import { revenue } from "../api/endpoints";
import type { RevenueReport } from "../api/types";
import { Card, EmptyState, ErrorState, PageHeader, PageSpinner } from "../components/ui";
import { formatMoney } from "../lib/format";

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

const monthLabel = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });

/** Instructors see their own courses; admins see the platform. Same figures, different scope. */
export function RevenuePage({ scope }: { scope: "instructor" | "platform" }) {
  const report = useQuery({
    queryKey: ["revenue", scope],
    queryFn: scope === "platform" ? revenue.platform : revenue.instructor,
  });
  const title = scope === "platform" ? "Platform revenue" : "Revenue";

  if (report.isPending) return <PageSpinner />;
  if (report.isError) return <ErrorState error={report.error} onRetry={() => report.refetch()} />;
  return (
    <div>
      <PageHeader title={title} />
      <Report data={report.data} />
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card>
      <p className="text-sm text-slate-600">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-slate-900">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </Card>
  );
}

const axisMoney = (currency: string) => (value: string | number) => formatMoney(Number(value) * 100, currency).replace(/\.00$/, "");

function Report({ data }: { data: RevenueReport }) {
  const { totals, byMonth, byCourse, currency } = data;
  const platform = data.scope === "platform";
  const money = (paise: number) => formatMoney(paise, currency);

  // Instructors earn their share; the platform view charts what was paid in.
  const monthKey = platform ? "grossCents" : "instructorShareCents";
  const monthSeries = byMonth.map((m) => m[monthKey] / 100);
  const monthOptions: ChartOptions<"bar"> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: false } },
    scales: { y: { beginAtZero: true, ticks: { callback: axisMoney(currency) } } },
  };
  const salesOptions: ChartOptions<"bar"> = {
    responsive: true,
    maintainAspectRatio: false,
    indexAxis: "y",
    plugins: { legend: { display: false } },
    scales: { x: { beginAtZero: true, ticks: { precision: 0 } } },
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {platform ? (
          <>
            <Tile label="Gross sales" value={money(totals.grossCents)} hint={`${totals.sales} paid ${totals.sales === 1 ? "order" : "orders"}`} />
            <Tile label="Platform fee (20 %)" value={money(totals.platformFeeCents)} />
            <Tile label="Paid to instructors" value={money(totals.instructorShareCents)} />
          </>
        ) : (
          <>
            <Tile label="Your revenue" value={money(totals.instructorShareCents)} hint="After the 20 % platform fee" />
            <Tile label="Gross sales" value={money(totals.grossCents)} hint={`${totals.sales} paid ${totals.sales === 1 ? "order" : "orders"}`} />
            <Tile label="Platform fee (20 %)" value={money(totals.platformFeeCents)} />
          </>
        )}
        <Tile label="Enrollments" value={String(totals.enrollments)} hint={`${totals.completed} completed · ${totals.completionRate}% completion`} />
      </div>

      <Card>
        <h2 className="mb-3 font-semibold">{platform ? "Gross sales by month" : "Your revenue by month"}</h2>
        <div className="h-64" role="img" aria-label={platform ? "Gross sales by month" : "Revenue by month"}>
          <Bar
            options={monthOptions}
            data={{
              labels: byMonth.map((m) => monthLabel(m.month)),
              datasets: [{ label: platform ? "Gross sales" : "Revenue", data: monthSeries, backgroundColor: "#4f46e5", borderRadius: 4 }],
            }}
          />
        </div>
      </Card>

      {byCourse.length === 0 ? (
        <EmptyState title="No published courses yet">Revenue and enrollments appear here once a course is published.</EmptyState>
      ) : (
        <>
          <Card>
            <h2 className="mb-3 font-semibold">Sales per course</h2>
            <div className="relative" style={{ height: `${Math.max(160, byCourse.length * 36 + 48)}px` }} role="img" aria-label="Sales per course">
              <Bar
                options={salesOptions}
                data={{
                  labels: byCourse.map((c) => c.title),
                  datasets: [{ label: "Sales", data: byCourse.map((c) => c.sales), backgroundColor: "#059669", borderRadius: 4 }],
                }}
              />
            </div>
          </Card>

          <Card className="overflow-x-auto">
            <h2 className="mb-3 font-semibold">Courses</h2>
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 pr-4 font-medium">Course</th>
                  <th className="py-2 pr-4 text-right font-medium">Sales</th>
                  <th className="py-2 pr-4 text-right font-medium">Gross</th>
                  <th className="py-2 pr-4 text-right font-medium">{platform ? "Platform fee" : "Your revenue"}</th>
                  <th className="py-2 pr-4 text-right font-medium">Enrollments</th>
                  <th className="py-2 text-right font-medium">Completion</th>
                </tr>
              </thead>
              <tbody>
                {byCourse.map((c) => (
                  <tr key={c.courseId} className="border-b border-slate-100 last:border-0">
                    <td className="py-2 pr-4 font-medium">{c.title}</td>
                    <td className="py-2 pr-4 text-right">{c.sales}</td>
                    <td className="py-2 pr-4 text-right">{money(c.grossCents)}</td>
                    <td className="py-2 pr-4 text-right">{money(platform ? c.platformFeeCents : c.instructorShareCents)}</td>
                    <td className="py-2 pr-4 text-right">{c.enrollments}</td>
                    <td className="py-2 text-right">
                      {c.completionRate}% <span className="text-slate-500">({c.completed}/{c.enrollments})</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  );
}
