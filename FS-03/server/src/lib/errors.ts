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

export const badRequest = (message: string, details?: unknown, code = "BAD_REQUEST") =>
  new HttpError(400, code, message, details);
export const unauthorized = (message = "Authentication required") =>
  new HttpError(401, "UNAUTHORIZED", message);
export const paymentRequired = (message: string) => new HttpError(402, "PAYMENT_REQUIRED", message);
export const forbidden = (message = "You do not have permission to do this", code = "FORBIDDEN") =>
  new HttpError(403, code, message);
export const notFound = (what = "Resource") => new HttpError(404, "NOT_FOUND", `${what} not found`);
export const conflict = (message: string, code = "CONFLICT", details?: unknown) =>
  new HttpError(409, code, message, details);
export const payloadTooLarge = (message: string) => new HttpError(413, "PAYLOAD_TOO_LARGE", message);
export const unsupportedMediaType = (message: string) =>
  new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", message);
export const unprocessable = (message: string, details?: unknown, code = "UNPROCESSABLE") =>
  new HttpError(422, code, message, details);
export const serviceUnavailable = (message: string, code = "SERVICE_UNAVAILABLE") => new HttpError(503, code, message);
