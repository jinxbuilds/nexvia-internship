import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

// Default handlers survive `resetHandlers()`. Every workspace page shows the notification bell,
// so its unread count gets an answer unless a test overrides it.
export const server = setupServer(
  http.get("/api/w/:slug/notifications/unread-count", () => HttpResponse.json({ count: 0 })),
);
