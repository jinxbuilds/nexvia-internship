import { Router } from "express";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import * as videos from "../videos/videos.controller.js";
import * as revenue from "../revenue/revenue.controller.js";
import { addInstructorLiveRoutes } from "../live/live.routes.js";
import * as payouts from "../payouts/payouts.controller.js";
import * as c from "./instructor.controller.js";

/** Mounted at /api/instructor. Every route acts on the caller's own courses only. */
export const instructorRouter = Router();
instructorRouter.use(requireAuth, requireRole("INSTRUCTOR"));

instructorRouter.get("/revenue", revenue.instructorRevenue);
instructorRouter.get("/payouts", payouts.mine);
instructorRouter.get("/courses", c.listCourses);
instructorRouter.post("/courses", c.createCourse);
instructorRouter.get("/courses/:courseId", c.getCourse);
instructorRouter.patch("/courses/:courseId", c.updateCourse);
instructorRouter.delete("/courses/:courseId", c.deleteCourse);
instructorRouter.post("/courses/:courseId/submit", c.submitCourse);

instructorRouter.post("/courses/:courseId/sections", c.createSection);
instructorRouter.put("/courses/:courseId/sections/order", c.reorderSections);
instructorRouter.patch("/sections/:sectionId", c.renameSection);
instructorRouter.delete("/sections/:sectionId", c.deleteSection);

instructorRouter.post("/sections/:sectionId/lessons", c.createLesson);
instructorRouter.put("/sections/:sectionId/lessons/order", c.reorderLessons);
instructorRouter.patch("/lessons/:lessonId", c.updateLesson);
instructorRouter.delete("/lessons/:lessonId", c.deleteLesson);

instructorRouter.get("/lessons/:lessonId/quiz", c.getQuiz);
instructorRouter.put("/lessons/:lessonId/quiz", c.saveQuiz);

instructorRouter.post("/lessons/:lessonId/video", videos.createUpload);
instructorRouter.put("/videos/:assetId/content", videos.uploadContent);
instructorRouter.post("/videos/:assetId/complete", videos.completeUpload);
instructorRouter.post("/videos/:assetId/retry", videos.retry);

addInstructorLiveRoutes(instructorRouter);
