/**
 * Resolves an API path ("/api/...") against the configured API origin. Leave VITE_API_BASE_URL empty
 * in normal use: paths then stay on the page's own origin (Vite proxy in dev, Vercel rewrite in
 * production), which keeps the session cookie first-party. A different origin would need CORS and
 * cross-site cookies on the server. Also used for URLs the API returns (upload targets, video streams).
 */
export function apiUrl(path: string): string {
  const base = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, "");
  return base && path.startsWith("/") ? `${base}${path}` : path;
}

/** Error body the API sends for every non-2xx response: { error: { code, message, details? } }. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export function isApiError(err: unknown, code?: string): err is ApiError {
  return err instanceof ApiError && (code === undefined || err.code === code);
}

async function toApiError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string; details?: unknown } };
    if (body.error?.code) {
      return new ApiError(res.status, body.error.code, body.error.message ?? res.statusText, body.error.details);
    }
  } catch {
    // Not a JSON error body (e.g. the proxy could not reach the API).
  }
  return new ApiError(res.status, "HTTP_ERROR", res.status >= 500 ? "The server is not responding" : res.statusText);
}

/** JSON request to the API (same origin by default); the session cookie goes along automatically. */
export async function api<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(apiUrl(path), {
      method: init.method ?? "GET",
      credentials: "include",
      headers: init.body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, "NETWORK_ERROR", "Could not reach the server. Check your connection.");
  }
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/**
 * Sends a file with XMLHttpRequest, because fetch cannot report upload progress.
 * The target is either the API (a relative path, sent with the session cookie) or
 * a presigned storage URL (absolute, sent without cookies). Resolves with the parsed
 * JSON response, or null when the response has no JSON body (as from S3).
 */
export function uploadFile<T>(
  target: { method: string; url: string; headers: Record<string, string> },
  file: Blob,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const toApi = target.url.startsWith("/");
    xhr.open(target.method, apiUrl(target.url));
    xhr.withCredentials = toApi;
    for (const [name, value] of Object.entries(target.headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        body = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(body as T);
        return;
      }
      const error = (body as { error?: { code?: string; message?: string } } | null)?.error;
      if (error || toApi) {
        reject(new ApiError(xhr.status, error?.code ?? "HTTP_ERROR", error?.message ?? "Upload failed"));
        return;
      }
      // Storage answers with XML; a refusal usually means the upload link expired or the file changed.
      reject(new ApiError(xhr.status, "STORAGE_REFUSED", "Storage refused the file. Please try the upload again."));
    };
    xhr.onerror = () => reject(new ApiError(0, "NETWORK_ERROR", "Upload failed: the connection was interrupted"));
    xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}
