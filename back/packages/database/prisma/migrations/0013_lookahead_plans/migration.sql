-- AlterTable
ALTER TABLE "AgentMission" ADD COLUMN "lookaheadPlanId" TEXT;

-- CreateTable
CREATE TABLE "LookaheadPlan" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "buildingId" TEXT,
    "buildingName" TEXT,
    "title" TEXT NOT NULL,
    "sourceFilename" TEXT NOT NULL,
    "startDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,
    "startWeekNumber" INTEGER NOT NULL DEFAULT 1,
    "endWeekNumber" INTEGER NOT NULL DEFAULT 3,
    "horizonWeeks" INTEGER NOT NULL DEFAULT 3,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "uploadedBy" TEXT NOT NULL,
    "erpSummaryJson" JSONB NOT NULL,
    "tasksJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LookaheadPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LookaheadTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keywordsJson" JSONB NOT NULL,
    "defaultExecutionMode" TEXT NOT NULL DEFAULT 'SUBCONTRATISTA',
    "itemsJson" JSONB NOT NULL,
    "learnedCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LookaheadTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentMission_tenantId_lookaheadPlanId_idx" ON "AgentMission"("tenantId", "lookaheadPlanId");

-- CreateIndex
CREATE UNIQUE INDEX "LookaheadPlan_tenantId_id_key" ON "LookaheadPlan"("tenantId", "id");

-- CreateIndex
CREATE INDEX "LookaheadPlan_tenantId_projectId_buildingId_createdAt_idx" ON "LookaheadPlan"("tenantId", "projectId", "buildingId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LookaheadTemplate_tenantId_key_key" ON "LookaheadTemplate"("tenantId", "key");

-- CreateIndex
CREATE INDEX "LookaheadTemplate_tenantId_idx" ON "LookaheadTemplate"("tenantId");

-- AddForeignKey
ALTER TABLE "AgentMission" ADD CONSTRAINT "AgentMission_lookaheadPlanId_fkey" FOREIGN KEY ("lookaheadPlanId") REFERENCES "LookaheadPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LookaheadPlan" ADD CONSTRAINT "LookaheadPlan_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LookaheadPlan" ADD CONSTRAINT "LookaheadPlan_tenantId_projectId_fkey" FOREIGN KEY ("tenantId", "projectId") REFERENCES "Project"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LookaheadPlan" ADD CONSTRAINT "LookaheadPlan_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "ProjectBuilding"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LookaheadTemplate" ADD CONSTRAINT "LookaheadTemplate_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
