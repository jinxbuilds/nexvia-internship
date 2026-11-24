-- AlterTable
ALTER TABLE "Sprint" ADD COLUMN     "committedIssueCount" INTEGER,
ADD COLUMN     "committedIssueIds" UUID[],
ADD COLUMN     "committedPoints" INTEGER;

-- CreateTable
CREATE TABLE "SprintReport" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "sprintId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "sprintName" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3) NOT NULL,
    "durationDays" DOUBLE PRECISION,
    "committedPoints" INTEGER,
    "committedIssues" INTEGER,
    "completedPoints" INTEGER NOT NULL,
    "completedIssues" INTEGER NOT NULL,
    "carriedOverPoints" INTEGER NOT NULL,
    "carriedOverIssues" INTEGER NOT NULL,
    "addedIssues" INTEGER,
    "addedPoints" INTEGER,
    "carriedOverTo" UUID,
    "issues" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SprintReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceSummary" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "issuesCreated" INTEGER NOT NULL,
    "issuesCompleted" INTEGER NOT NULL,
    "commentsAdded" INTEGER NOT NULL,
    "sprintsCompleted" INTEGER NOT NULL,
    "activeMembers" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceSummary_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SprintReport_workspaceId_projectId_completedAt_idx" ON "SprintReport"("workspaceId", "projectId", "completedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SprintReport_workspaceId_id_key" ON "SprintReport"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SprintReport_workspaceId_sprintId_key" ON "SprintReport"("workspaceId", "sprintId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceSummary_workspaceId_id_key" ON "WorkspaceSummary"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceSummary_workspaceId_periodStart_key" ON "WorkspaceSummary"("workspaceId", "periodStart");

-- AddForeignKey
ALTER TABLE "SprintReport" ADD CONSTRAINT "SprintReport_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SprintReport" ADD CONSTRAINT "SprintReport_workspaceId_sprintId_fkey" FOREIGN KEY ("workspaceId", "sprintId") REFERENCES "Sprint"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceSummary" ADD CONSTRAINT "WorkspaceSummary_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
