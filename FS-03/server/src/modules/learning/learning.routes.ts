import { Router } from "express";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import * as videos from "../videos/videos.controller.js";
import * as certificates from "../certificates/certificates.service.js";
import { parseId } from "../../lib/validation.js";
import { userOf } from "../../middleware/auth.js";
import { addLearnerLiveRoutes } from "../live/live.routes.js";
import * as c from "./learning.controller.js";

/** Mounted at /api/learn. */
export const learnRouter = Router();
learnRouter.use(requireAuth);
learnRouter.get("/enrollments", requireRole("STUDENT"), c.myEnrollments);
learnRouter.get("/courses/:courseId", c.coursePlayer);
learnRouter.get("/courses/:courseId/certificate", requireRole("STUDENT"), async (req, res) => {
  res.json(await certificates.mine(userOf(req).id, parseId(req.params.courseId, "Course")));
});

addLearnerLiveRoutes(learnRouter);

/**
 * Mounted at /api/lessons. Lesson access (enrolled student, the course's
 * instructor or an admin) is checked per lesson by `loadLessonForViewer`.
 */
export const lessonsRouter = Router();
lessonsRouter.use(requireAuth);
lessonsRouter.get("/:lessonId", c.lesson);
lessonsRouter.get("/:lessonId/video", videos.stream);
lessonsRouter.get("/:lessonId/hls/:file", videos.hlsFile);
lessonsRouter.get("/:lessonId/hls/:rendition/:file", videos.hlsFile);
lessonsRouter.put("/:lessonId/progress", c.saveVideoPosition);
lessonsRouter.post("/:lessonId/complete", c.completeLesson);
lessonsRouter.get("/:lessonId/quiz", c.getQuiz);
lessonsRouter.get("/:lessonId/quiz/attempts", c.listAttempts);
lessonsRouter.post("/:lessonId/quiz/attempts", c.submitAttempt);
