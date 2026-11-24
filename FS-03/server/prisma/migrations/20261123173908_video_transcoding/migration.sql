-- AlterTable
ALTER TABLE "VideoAsset" ADD COLUMN     "durationSeconds" DOUBLE PRECISION,
ADD COLUMN     "failureReason" TEXT,
ADD COLUMN     "hlsKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "hlsMasterKey" TEXT,
ADD COLUMN     "processingStartedAt" TIMESTAMP(3),
ADD COLUMN     "readyAt" TIMESTAMP(3),
ADD COLUMN     "renditions" JSONB,
ADD COLUMN     "transcodeAttempts" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "VideoAsset_status_idx" ON "VideoAsset"("status");
