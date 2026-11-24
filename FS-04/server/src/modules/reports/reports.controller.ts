import type { Request, Response } from "express";
import { z } from "zod";
import { parseId } from "../../lib/validation.js";
import { ctxOf } from "../../middleware/workspace-context.js";
import * as service from "./reports.service.js";

const listQuery = z.object({ projectId: z.uuid().optional() });
const sprintId = (req: Request) => parseId(req.params.sprintId, "Sprint report");

export async function listSprintReports(req: Request, res: Response) {
  const { projectId } = listQuery.parse(req.query);
  res.json(await service.listSprintReports(ctxOf(req), projectId));
}

export async function getSprintReport(req: Request, res: Response) {
  res.json(await service.getSprintReport(ctxOf(req), sprintId(req)));
}

export async function downloadSprintReport(req: Request, res: Response) {
  const { fileName, csv } = await service.sprintReportFile(ctxOf(req), sprintId(req));
  res
    .type("text/csv; charset=utf-8")
    .attachment(fileName)
    .set("Cache-Control", "no-store")
    .send(csv);
}

export async function listWeeklySummaries(req: Request, res: Response) {
  res.json(await service.listWeeklySummaries(ctxOf(req)));
}
