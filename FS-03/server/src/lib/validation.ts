import { z } from "zod";
import { notFound } from "./errors.js";

/**
 * Path ids that are not valid UUIDs cannot exist, so they are reported as
 * "not found" rather than as a validation error.
 */
export function parseId(value: unknown, what: string): string {
  const result = z.uuid().safeParse(value);
  if (!result.success) throw notFound(what);
  return result.data;
}

export const uuid = z.uuid();
