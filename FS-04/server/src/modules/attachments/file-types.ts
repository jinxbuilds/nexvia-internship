/** Largest attachment accepted (bytes). */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const ZIP = [0x50, 0x4b] as const; // "PK": zip and the Office Open XML formats built on it

interface FileType {
  extensions: readonly string[];
  /** Leading bytes the file must start with; null for text formats (checked for NUL bytes instead). */
  signatures: readonly (readonly number[])[] | null;
}

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

/** Allow-list of attachment types: common documents and images. */
export const FILE_TYPES: Readonly<Record<string, FileType>> = {
  "image/png": { extensions: [".png"], signatures: [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]] },
  "image/jpeg": { extensions: [".jpg", ".jpeg"], signatures: [[0xff, 0xd8, 0xff]] },
  "image/gif": { extensions: [".gif"], signatures: [ascii("GIF87a"), ascii("GIF89a")] },
  "image/webp": { extensions: [".webp"], signatures: [ascii("RIFF")] },
  "application/pdf": { extensions: [".pdf"], signatures: [ascii("%PDF-")] },
  "application/zip": { extensions: [".zip"], signatures: [ZIP] },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { extensions: [".docx"], signatures: [ZIP] },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { extensions: [".xlsx"], signatures: [ZIP] },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": { extensions: [".pptx"], signatures: [ZIP] },
  "text/plain": { extensions: [".txt", ".log"], signatures: null },
  "text/csv": { extensions: [".csv"], signatures: null },
  "text/markdown": { extensions: [".md"], signatures: null },
  "application/json": { extensions: [".json"], signatures: null },
};

/** Bytes read from the start of an uploaded file to check its type. */
export const SNIFF_BYTES = 512;

export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(dot).toLowerCase() : "";
}

export function isAllowedType(contentType: string, fileName: string): boolean {
  const type = FILE_TYPES[contentType];
  return Boolean(type && type.extensions.includes(extensionOf(fileName)));
}

/** True when the file's first bytes fit the declared type. */
export function contentMatches(contentType: string, head: Buffer): boolean {
  const type = FILE_TYPES[contentType];
  if (!type) return false;
  if (type.signatures === null) return !head.includes(0); // text: no NUL bytes
  if (contentType === "image/webp" && head.subarray(8, 12).toString("latin1") !== "WEBP") return false;
  return type.signatures.some((sig) => sig.every((byte, i) => head[i] === byte));
}

/**
 * The file name used inside the storage key: ASCII letters, digits, dot, dash and
 * underscore only, at most 100 characters, keeping the extension.
 */
export function safeKeyName(fileName: string): string {
  const ext = extensionOf(fileName);
  const base = fileName
    .slice(0, fileName.length - ext.length)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "") // drop combining accents: "é" -> "e"
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[._]+|[._]+$/g, "")
    .slice(0, 100 - ext.length);
  return `${base || "file"}${ext}`;
}
