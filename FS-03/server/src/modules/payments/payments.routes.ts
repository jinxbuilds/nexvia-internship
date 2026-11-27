import express, { Router } from "express";
import * as c from "./payments.controller.js";

/**
 * Razorpay webhook. Mounted before express.json() so the signature is computed over the raw
 * bytes. No session: the signature is the authentication.
 */
export const paymentsWebhookRouter = Router();
paymentsWebhookRouter.post("/", express.raw({ type: "application/json", limit: "1mb" }), c.webhook);
