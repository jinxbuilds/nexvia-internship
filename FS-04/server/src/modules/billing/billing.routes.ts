import express, { Router } from "express";
import type { WorkspaceRoute } from "../../lib/routes.js";
import * as controller from "./billing.controller.js";

export const billingRoutes: WorkspaceRoute[] = [
  { method: "get", path: "/billing", permission: "billing:read", handler: controller.overview },
  { method: "post", path: "/billing/checkout", permission: "billing:manage", handler: controller.checkout },
  { method: "post", path: "/billing/checkout/confirm", permission: "billing:manage", handler: controller.confirm },
  { method: "post", path: "/billing/cancel", permission: "billing:manage", handler: controller.cancel },
  { method: "post", path: "/billing/portal", permission: "billing:manage", handler: controller.portal },
];

/**
 * Payment provider webhook endpoint (the provider selected by BILLING_PROVIDER). Mounted before express.json(): signature verification needs
 * the exact bytes Stripe sent. No session auth; the provider's signature is the authentication.
 */
export const billingWebhookRouter = Router();
billingWebhookRouter.post("/", express.raw({ type: "application/json", limit: "1mb" }), controller.webhook);
