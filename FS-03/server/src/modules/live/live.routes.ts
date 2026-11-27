import { Router, type Request, type Response } from "express";
import { parseId } from "../../lib/validation.js";
import { requireAuth, requireRole, userOf } from "../../middleware/auth.js";
import * as live from "./live.service.js";

const sessionId = (req: Request) => parseId(req.params.sessionId, "Live session");
const courseId = (req: Request) => parseId(req.params.courseId, "Course");

/** Instructor routes, added to /api/instructor (which already requires the INSTRUCTOR role). */
export function addInstructorLiveRoutes(router: Router) {
  router.get("/courses/:courseId/live-sessions", async (req: Request, res: Response) => {
    res.json({ data: await live.listForInstructor(courseId(req), userOf(req)) });
  });
  router.post("/courses/:courseId/live-sessions", async (req: Request, res: Response) => {
    res.status(201).json(await live.schedule(courseId(req), userOf(req), live.createSessionSchema.parse(req.body)));
  });
  router.post("/live-sessions/:sessionId/start", async (req: Request, res: Response) => {
    res.json(await live.start(sessionId(req), userOf(req)));
  });
  router.post("/live-sessions/:sessionId/end", async (req: Request, res: Response) => {
    res.json(await live.end(sessionId(req), userOf(req)));
  });
  router.delete("/live-sessions/:sessionId", async (req: Request, res: Response) => {
    await live.cancel(sessionId(req), userOf(req));
    res.status(204).end();
  });
}

/** Student side, added to /api/learn. */
export function addLearnerLiveRoutes(router: Router) {
  router.get("/live-sessions", requireRole("STUDENT"), async (req: Request, res: Response) => {
    res.json({ data: await live.openForStudent(userOf(req).id) });
  });
  router.get("/courses/:courseId/live-sessions", async (req: Request, res: Response) => {
    res.json({ data: await live.openForCourse(courseId(req), userOf(req)) });
  });
}

/** Mounted at /api/live-sessions. */
export const liveRouter = Router();
liveRouter.use(requireAuth);
liveRouter.post("/:sessionId/token", async (req: Request, res: Response) => {
  // A token is a credential: never cache it.
  res.setHeader("Cache-Control", "no-store");
  res.json(await live.joinToken(sessionId(req), userOf(req)));
});
