export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new HttpError(400, "BAD_REQUEST", message, details);
export const unauthorized = (message = "Authentication required") =>
  new HttpError(401, "UNAUTHORIZED", message);
export const forbidden = (message = "You do not have permission to do this") =>
  new HttpError(403, "FORBIDDEN", message);
export const notFound = (what = "Resource") => new HttpError(404, "NOT_FOUND", `${what} not found`);
export const paymentRequired = (message: string, code: string, details?: unknown) =>
  new HttpError(402, code, message, details);
export const serviceUnavailable = (message: string, code: string) => new HttpError(503, code, message);
export const conflict = (message: string, code = "CONFLICT", details?: unknown) =>
  new HttpError(409, code, message, details);
