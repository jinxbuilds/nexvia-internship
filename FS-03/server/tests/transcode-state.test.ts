import { describe, expect, it } from "vitest";
import type { VideoStatus } from "../src/generated/prisma/client.js";
import { prisma } from "../src/lib/prisma.js";
import { canTransition, transition } from "../src/modules/videos/transcode-state.js";
import { addLesson, addSection, createCourse, registerUser, uploadVideo } from "./helpers.js";

const ALL: VideoStatus[] = ["AWAITING_UPLOAD", "UPLOADED", "PROCESSING", "READY", "FAILED"];
const ALLOWED = new Set([
  "AWAITING_UPLOAD>UPLOADED",
  "UPLOADED>PROCESSING",
  "PROCESSING>PROCESSING",
  "PROCESSING>READY",
  "PROCESSING>FAILED",
  "PROCESSING>UPLOADED",
  "FAILED>UPLOADED",
]);

async function uploadedAsset() {
  const instructor = await registerUser("INSTRUCTOR");
  const course = await createCourse(instructor);
  const section = await addSection(instructor, course.id);
  const lesson = await addLesson(instructor, section.id, "VIDEO");
  const { assetId } = await uploadVideo(instructor, lesson.id);
  return assetId;
}

describe("video status state machine", () => {
  it("allows exactly the documented transitions", () => {
    for (const from of ALL) {
      for (const to of ALL) {
        expect(canTransition(from, to), `${from} → ${to}`).toBe(ALLOWED.has(`${from}>${to}`));
      }
    }
  });

  it("refuses to attempt a forbidden transition", async () => {
    const assetId = await uploadedAsset();
    await expect(transition(prisma, assetId, ["UPLOADED"], "READY")).rejects.toThrow("Invalid video status change UPLOADED → READY");
    await expect(transition(prisma, assetId, ["READY"], "FAILED")).rejects.toThrow();
  });

  it("applies a transition only while the row is still in the expected state", async () => {
    const assetId = await uploadedAsset();
    expect(await transition(prisma, assetId, ["UPLOADED"], "PROCESSING", { processingStartedAt: new Date() })).toBe(true);
    expect(await transition(prisma, assetId, ["PROCESSING"], "READY", { readyAt: new Date() })).toBe(true);

    // A stale worker that still believes the asset is processing cannot overwrite READY.
    expect(await transition(prisma, assetId, ["PROCESSING"], "FAILED", { failureReason: "late failure" })).toBe(false);
    const row = await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } });
    expect(row.status).toBe("READY");
    expect(row.failureReason).toBeNull();
  });
});
