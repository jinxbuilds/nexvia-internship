import { pino } from "pino";
import { env } from "../config/env.js";

const level = env.LOG_LEVEL ?? (env.NODE_ENV === "test" ? "silent" : "info");

export const logger = pino({
  level,
  redact: ["req.headers.cookie", "req.headers.authorization", 'res.headers["set-cookie"]'],
  ...(env.NODE_ENV === "development"
    ? { transport: { target: "pino-pretty", options: { singleLine: true } } }
    : {}),
});
