import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { ensurePayouts } from "../src/modules/payouts/payouts.service.js";
import { settleOrder, splitAmount } from "../src/modules/payments/payments.service.js";
import { createAdmin, publishedCourse, registerUser, type TestUser } from "./helpers.js";

async function payment(course: { id: string }, instructor: TestUser, student: TestUser, amount: number, status: "PAID" | "CREATED" = "PAID") {
  const { platformFeeCents, instructorShareCents } = splitAmount(amount);
  return prisma.payment.create({
    data: {
      userId: student.id,
      courseId: course.id,
      instructorId: instructor.id,
      providerOrderId: `order_${crypto.randomUUID()}`,
      providerPaymentId: status === "PAID" ? `pay_${crypto.randomUUID()}` : null,
      amountCents: amount,
      currency: "inr",
      platformFeeCents,
      instructorShareCents,
      status,
      paidAt: status === "PAID" ? new Date() : null,
    },
  });
}

async function setup(amounts: number[]) {
  const { instructor, course } = await publishedCourse({ priceCents: 49_900 });
  const admin = await createAdmin();
  for (const amount of amounts) await payment(course, instructor, await registerUser("STUDENT"), amount);
  return { instructor, admin, course };
}

const mine = async (instructor: TestUser) => (await instructor.agent.get("/api/instructor/payouts")).body;
const adminRows = async (admin: TestUser, instructorId: string) =>
  (await admin.agent.get(`/api/admin/payouts?instructorId=${instructorId}`)).body;

describe("payout ledger", () => {
  it("is limited to the right roles", async () => {
    const { instructor, admin } = await setup([10_000]);
    const student = await registerUser("STUDENT");
    const rows = (await adminRows(admin, instructor.id)).data as { id: string }[];
    const id = rows[0]!.id;

    for (const user of [instructor, student]) {
      expect((await user.agent.get("/api/admin/payouts")).status).toBe(403);
      expect((await user.agent.post(`/api/admin/payouts/${id}/pay`).send({ reference: "UTR1" })).status).toBe(403);
      expect((await user.agent.post(`/api/admin/payouts/${id}/hold`)).status).toBe(403);
    }
    expect((await student.agent.get("/api/instructor/payouts")).status).toBe(403);
    expect((await admin.agent.get("/api/instructor/payouts")).status).toBe(403);
    expect((await admin.agent.post(`/api/admin/payouts/${crypto.randomUUID()}/hold`)).status).toBe(404);
    expect((await admin.agent.post("/api/admin/payouts/not-an-id/hold")).status).toBe(404);
  });

  it("creates payouts idempotently from PAID payments only", async () => {
    const { instructor, admin, course } = await setup([10_000, 20_000]);
    await payment(course, instructor, await registerUser("STUDENT"), 30_000, "CREATED");

    await ensurePayouts();
    await ensurePayouts();
    const first = await adminRows(admin, instructor.id);
    expect(first.data).toHaveLength(2);
    expect(await prisma.payout.count({ where: { instructorId: instructor.id } })).toBe(2);
  });

  it("creates the payout when an order settles, once", async () => {
    const { instructor, course } = await setup([]);
    const student = await registerUser("STUDENT");
    const created = await payment(course, instructor, student, 49_900, "CREATED");
    await settleOrder(prisma, { orderId: created.providerOrderId, paymentId: `pay_${crypto.randomUUID()}` });
    await settleOrder(prisma, { orderId: created.providerOrderId, paymentId: `pay_${crypto.randomUUID()}` });
    const payouts = await prisma.payout.findMany({ where: { paymentId: created.id } });
    expect(payouts).toHaveLength(1);
    expect(payouts[0]).toMatchObject({ status: "PENDING", amountCents: splitAmount(49_900).instructorShareCents });
  });

  it("moves PENDING <-> HELD -> PAID, requires a reference, and PAID is final", async () => {
    const { instructor, admin } = await setup([10_000]);
    const id = ((await adminRows(admin, instructor.id)).data as { id: string }[])[0]!.id;
    const act = (action: string, body: object = {}) => admin.agent.post(`/api/admin/payouts/${id}/${action}`).send(body);

    expect((await act("release")).status).toBe(409); // not held
    const held = await act("hold", { note: "Awaiting bank details" });
    expect(held.body).toMatchObject({ status: "HELD", note: "Awaiting bank details", updatedById: admin.id });
    expect((await act("hold")).status).toBe(409);
    expect((await act("release")).body.status).toBe("PENDING");
    expect((await act("pay", {})).status).toBe(400); // reference required
    expect((await act("hold")).body.status).toBe("HELD");

    const paid = await act("pay", { reference: "UTR-12345", note: "Bank transfer" });
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ status: "PAID", reference: "UTR-12345", updatedById: admin.id });
    expect(paid.body.paidAt).not.toBeNull();
    for (const action of ["hold", "release"]) expect((await act(action)).status).toBe(409);
    expect((await act("pay", { reference: "again" })).status).toBe(409);

    const log = await prisma.auditLog.findMany({ where: { entity: "Payout", entityId: id }, orderBy: { createdAt: "asc" } });
    expect(log.map((l) => l.action)).toEqual(["payout.hold", "payout.release", "payout.hold", "payout.pay"]);
  });

  it("shows the instructor Earned, Pending, On hold and Paid out, matching the admin totals", async () => {
    const { instructor, admin } = await setup([10_000, 20_000, 30_000]);
    const share = (n: number) => splitAmount(n).instructorShareCents;
    const rows = (await adminRows(admin, instructor.id)).data as { id: string; amountCents: number }[];
    const byAmount = new Map(rows.map((r) => [r.amountCents, r.id]));

    await admin.agent.post(`/api/admin/payouts/${byAmount.get(share(20_000))}/hold`);
    await admin.agent.post(`/api/admin/payouts/${byAmount.get(share(30_000))}/pay`).send({ reference: "UTR-9" });

    const expected = {
      earnedCents: share(10_000) + share(20_000) + share(30_000),
      pendingCents: share(10_000),
      heldCents: share(20_000),
      paidCents: share(30_000),
    };
    const own = await mine(instructor);
    expect(own.totals).toEqual(expected);
    expect(own.data.filter((p: { status: string }) => p.status === "PAID")).toHaveLength(1);
    expect(own.data.find((p: { status: string }) => p.status === "PAID")).toMatchObject({ reference: "UTR-9" });

    const adm = await adminRows(admin, instructor.id);
    expect(adm.instructors.find((i: { instructorId: string }) => i.instructorId === instructor.id)).toMatchObject(expected);

    // The revenue dashboards read the same ledger: instructor earned = sum of PAID payment shares.
    const revenue = (await instructor.agent.get("/api/instructor/revenue")).body;
    expect(revenue.totals.instructorShareCents).toBe(expected.earnedCents);
    expect(revenue.payouts).toEqual(expected);
    const platform = (await admin.agent.get("/api/admin/revenue")).body;
    expect(platform.payouts.earnedCents).toBe(platform.totals.instructorShareCents);
  });
});
