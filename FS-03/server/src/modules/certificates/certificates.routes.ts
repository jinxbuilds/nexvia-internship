import { Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { parseId } from "../../lib/validation.js";
import { requireAuth, requireRole, userOf } from "../../middleware/auth.js";
import * as service from "./certificates.service.js";

/** Mounted at /api/certificates. */
export const certificatesRouter = Router();

// Public: anyone holding a code can check it. Codes are random, but guessing is still rate limited.
const verifyLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false });
certificatesRouter.get("/verify/:code", verifyLimit, async (req: Request, res: Response) => {
  res.json(await service.verify(String(req.params.code)));
});

certificatesRouter.get("/:id/download", requireAuth, requireRole("STUDENT"), async (req: Request, res: Response) => {
  res.json(await service.downloadLink(parseId(req.params.id, "Certificate"), userOf(req)));
});

// Local driver only: the API streams the file. With S3 the download link points at S3 itself.
certificatesRouter.get("/:id/file", requireAuth, requireRole("STUDENT"), async (req: Request, res: Response) => {
  const { fileName, body } = await service.fileFor(parseId(req.params.id, "Certificate"), userOf(req));
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(body);
});
