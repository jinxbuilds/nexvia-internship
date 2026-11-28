// Production check for the admin controls: an admin edits a price, an admin marks a payout PAID,
// and the instructor sees the same figures. Credentials come from the environment, never from the repo.
//
//   $env:BASE_URL="https://nexvia-fs03.vercel.app"
//   $env:ADMIN_EMAIL="..."; $env:ADMIN_PASSWORD="..."
//   $env:INSTRUCTOR_EMAIL="..."; $env:INSTRUCTOR_PASSWORD="..."
//   node FS-03/scripts/prod-admin-check.mjs
//
// It needs a PENDING payout owned by that instructor (a paid sale of one of their courses).
// Marking it PAID is final: the script does that to exactly one payout and says which.
// The price edit is reverted at the end.

const { BASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD, INSTRUCTOR_EMAIL, INSTRUCTOR_PASSWORD } = process.env;
for (const [k, v] of Object.entries({ BASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD, INSTRUCTOR_EMAIL, INSTRUCTOR_PASSWORD })) {
  if (!v) throw new Error(`Set ${k}`);
}

let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

/** A cookie-keeping client for one user. */
async function session(email, password) {
  let cookie = "";
  const call = async (method, path, body) => {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie?.() ?? [];
    if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  const login = await call("POST", "/api/auth/login", { email, password });
  if (login.status !== 200) throw new Error(`Login failed for ${email}: ${login.status}`);
  return call.bind(null);
}

/** Stops the run with a plain message (reported as a failed check) instead of a TypeError. */
class Stop extends Error {}
const need = (ok, message) => {
  if (!ok) throw new Stop(message);
};

async function main() {
  const admin = await session(ADMIN_EMAIL, ADMIN_PASSWORD);
  const instructor = await session(INSTRUCTOR_EMAIL, INSTRUCTOR_PASSWORD);

  // 1. Admin edits a price on one of the instructor's published courses, then reverts it.
  const list = await admin("GET", "/api/admin/manage/courses");
  need(list.status === 200, `Could not list courses as admin (HTTP ${list.status})`);
  const courses = list.body.data.filter(
    (c) => c.instructor.email === INSTRUCTOR_EMAIL && c.status === "PUBLISHED" && !c.archivedAt && c.priceCents > 0,
  );
  check("instructor has a published paid course", courses.length > 0);
  need(courses.length > 0, `${INSTRUCTOR_EMAIL} has no published paid course; nothing to edit`);
  const course = courses[0];
  const newPrice = course.priceCents + 100;
  let edited = false;
  try {
    const res = await admin("PATCH", `/api/admin/manage/courses/${course.id}`, { priceCents: newPrice });
    edited = res.status === 200;
    check("admin edits the price", edited && res.body.priceCents === newPrice, `${course.priceCents} -> ${newPrice}`);
    const detail = await admin("GET", `/api/courses/${course.slug}`);
    check("catalog shows the new price", detail.body?.priceCents === newPrice);
  } finally {
    if (edited) {
      const back = await admin("PATCH", `/api/admin/manage/courses/${course.id}`, { priceCents: course.priceCents });
      check("price reverted", back.status === 200 && back.body.priceCents === course.priceCents);
    }
  }

  // 2. Admin marks one payout PAID; instructor and admin figures agree.
  const before = (await instructor("GET", "/api/instructor/payouts")).body;
  const adminBefore = (await admin("GET", "/api/admin/payouts")).body;
  const target = adminBefore.data.find((p) => p.status === "PENDING" && p.instructor?.email === INSTRUCTOR_EMAIL);
  check("a PENDING payout exists for the instructor", Boolean(target));
  need(target, `${INSTRUCTOR_EMAIL} has no PENDING payout; make a paid sale of one of their courses first`);

  const reference = `CHECK-${new Date().toISOString().slice(0, 10)}`;
  const paid = await admin("POST", `/api/admin/payouts/${target.id}/pay`, { reference, note: "prod-admin-check" });
  check("admin marks the payout PAID", paid.status === 200 && paid.body.status === "PAID", `payout ${target.id}`);
  check("PAID is final", (await admin("POST", `/api/admin/payouts/${target.id}/hold`)).status === 409);

  const after = (await instructor("GET", "/api/instructor/payouts")).body;
  const revenue = (await instructor("GET", "/api/instructor/revenue")).body;
  const adminAfter = (await admin("GET", "/api/admin/payouts")).body;
  const row = adminAfter.instructors.find((i) => i.email === INSTRUCTOR_EMAIL);

  check("instructor Paid out rose by the payout amount", after.totals.paidCents === before.totals.paidCents + target.amountCents);
  check("instructor Pending fell by the same amount", after.totals.pendingCents === before.totals.pendingCents - target.amountCents);
  check("instructor history shows the reference", after.data.some((p) => p.id === target.id && p.reference === reference));
  check("revenue page figures equal payout figures", JSON.stringify(revenue.payouts) === JSON.stringify(after.totals));
  check("admin per-instructor row equals instructor view", Boolean(row) && row.paidCents === after.totals.paidCents && row.earnedCents === after.totals.earnedCents);
  check("earned = pending + held + paid", after.totals.earnedCents === after.totals.pendingCents + after.totals.heldCents + after.totals.paidCents);
}

try {
  await main();
} catch (err) {
  failed++;
  console.log(`FAIL  ${err instanceof Stop ? err.message : `Unexpected error: ${err.message}`}`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
