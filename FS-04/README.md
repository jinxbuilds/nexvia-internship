# FS-04 — Multi-Tenant SaaS Project Management

> Work in progress: the setup, architecture and API sections are still to be written (see `DEVELOPMENT_LOG.md`).
> For now, this file records where the project deviates from the brief, and notes on the demo data.

## Deviations from the brief

### Backend: Node.js instead of Django REST Framework and Celery

The brief lists Node.js, Express, Prisma and Vitest, but milestones 2 and 5 mention Django REST Framework and Celery. This project uses **Node.js + Express + Prisma** throughout:

- "Permissions per role" is an Express RBAC middleware with one permission map.
- Celery's role (background jobs) is taken by **BullMQ + Redis**.

This keeps one language across both internship projects. Celery also has no official Windows support.

### Payments: Razorpay (test mode) instead of Stripe

Milestone 6 asks for Stripe Billing in test mode. **Stripe onboarding in India is invite-only**, so a Stripe account could not be used. Billing therefore runs on **Razorpay in test mode**:

- Plans: Free (2 projects, 5 members) and Pro at ₹999/month (unlimited projects, 50 members).
- Razorpay Checkout opens from the Billing page, and the server verifies the payment signature.
- Webhooks are verified over the raw request body and applied once per event id.
- Razorpay has no hosted customer portal, so the OWNER cancels in the app with "Cancel at end of billing cycle".
- Only test keys (`rzp_test_…`) are accepted; the server refuses to start with a live key.

The **Stripe implementation** (Checkout, Customer Portal, signed webhooks) is kept behind the same billing interface and can be selected with `BILLING_PROVIDER=stripe`. It has its own tests using fixture data, but it is **not used in the demo**.

### Plan limits after a downgrade

When a workspace returns to Free, nothing is deleted, and existing projects and members stay usable. New projects or members above the Free limit are refused with HTTP 402 `PLAN_LIMIT_REACHED`. This lasts until the workspace is back under the limit or upgrades again.

## Demo data

`npm run db:seed` (in `server/`) creates two demo workspaces.

**`acme-demo` is intentionally over the Free plan limit** to demonstrate enforcement. It has 6 members (limit 5) and 2 projects (limit 2), so adding a member or a third project is refused with an upgrade hint.

To try creating a project, do one of these:

- Upgrade `acme-demo` to Pro as its OWNER on the Billing page. Pay with Razorpay's test card for subscriptions, **4718 6091 0820 4366**: use any future expiry date and any CVV, then choose *Success* on the test bank page. No real payment is taken.
- Create a new workspace. It starts empty on the Free plan.
