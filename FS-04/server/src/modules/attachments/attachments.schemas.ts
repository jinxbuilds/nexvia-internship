import { z } from "zod";
import { FILE_TYPES, isAllowedType, MAX_ATTACHMENT_BYTES } from "./file-types.js";

export const requestUploadSchema = z
  .object({
    fileName: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .refine((v) => !/[\u0000-\u001f\u007f/\\]/.test(v), "File name contains invalid characters"),
    contentType: z.string().refine((v) => v in FILE_TYPES, "This file type is not allowed"),
    sizeBytes: z
      .number()
      .int()
      .min(1, "The file is empty")
      .max(MAX_ATTACHMENT_BYTES, `Files can be at most ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`),
  })
  .refine((v) => isAllowedType(v.contentType, v.fileName), {
    path: ["fileName"],
    message: "The file extension does not match the file type",
  });

export type RequestUploadInput = z.infer<typeof requestUploadSchema>;
