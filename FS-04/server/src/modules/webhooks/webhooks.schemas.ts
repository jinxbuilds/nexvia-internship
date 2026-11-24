import { z } from "zod";
import { WEBHOOK_EVENTS } from "../../lib/events.js";

const url = z.string().trim().min(1).max(2000);
const events = z
  .array(z.enum(WEBHOOK_EVENTS))
  .min(1, "Choose at least one event")
  .transform((list) => [...new Set(list)]);

export const createWebhookSchema = z.object({ url, events });

export const updateWebhookSchema = z
  .object({
    url: url.optional(),
    events: events.optional(),
    // Re-enabling an endpoint (for example after it was disabled automatically) resets its failure count.
    enabled: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update");

export type CreateWebhookInput = z.infer<typeof createWebhookSchema>;
export type UpdateWebhookInput = z.infer<typeof updateWebhookSchema>;
