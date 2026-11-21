import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";
import { server } from "./server";

// Typing with user-event on a cold run can take longer than the 1 s default.
configure({ asyncUtilTimeout: 3000 });

// MSW answers fetch at the network layer, so components use the same API client
// as in the browser; any request a test did not set up fails the test.
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());
