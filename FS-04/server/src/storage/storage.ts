/** Where and how the browser sends an attachment's bytes. */
export interface UploadTarget {
  method: "PUT";
  url: string;
  headers: Record<string, string>;
  /** Null when the PUT goes to the API itself and already confirms the upload (local driver). */
  confirmUrl: string | null;
}

export interface StoredObject {
  storageKey: string;
  contentType: string;
  sizeBytes: number;
  fileName: string;
}

/** API paths the drivers may hand out; built per request because they contain the workspace slug. */
export interface ApiPaths {
  content: string;
  confirm: string;
}

export interface StorageService {
  readonly driver: "LOCAL" | "S3";
  uploadTarget(object: StoredObject, paths: ApiPaths): Promise<UploadTarget>;
  /** Short-lived URL that downloads the object as an attachment (never inline). */
  downloadUrl(object: StoredObject, paths: ApiPaths): Promise<{ url: string; expiresAt: Date }>;
  stat(key: string): Promise<{ sizeBytes: number; contentType?: string } | null>;
  readHead(key: string, length: number): Promise<Buffer>;
  delete(key: string): Promise<void>;
}

/** `attachment; filename="ascii fallback"; filename*=UTF-8''<percent-encoded>` (RFC 6266 / 5987). */
export function contentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
