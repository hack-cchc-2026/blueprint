-- AlterEnum
ALTER TYPE "ProjectRole" ADD VALUE 'FIELD_WORKER';

-- AlterTable
ALTER TABLE "PlanningConstraint" ADD COLUMN     "supplySupplier" TEXT;

-- AlterTable
ALTER TABLE "AutomationRule" ADD COLUMN     "armedByUserId" TEXT,
ADD COLUMN     "armedModes" JSONB,
ADD COLUMN     "continuous" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "nextScanAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "SupplyCase" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "sourceRuleIds" TEXT[],
    "caseKey" TEXT NOT NULL,
    "missionId" TEXT,
    "constraintIds" TEXT[],
    "orderId" TEXT,
    "title" TEXT NOT NULL,
    "material" TEXT NOT NULL,
    "supplier" TEXT,
    "unit" TEXT NOT NULL,
    "remaining" DOUBLE PRECISION NOT NULL,
    "available" DOUBLE PRECISION NOT NULL,
    "audience" JSONB NOT NULL,
    "stage" TEXT NOT NULL DEFAULT 'CHECK_STOCK',
    "owner" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "proposal" JSONB,
    "folio" TEXT,
    "nextCheckAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplyCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplyStep" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "reference" TEXT,
    "destination" TEXT,
    "providerJobId" TEXT,
    "deadline" TIMESTAMP(3),
    "evidence" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplyStep_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupplyCase_nextCheckAt_idx" ON "SupplyCase"("nextCheckAt");

-- CreateIndex
CREATE UNIQUE INDEX "SupplyCase_tenantId_projectId_caseKey_key" ON "SupplyCase"("tenantId", "projectId", "caseKey");

-- CreateIndex
CREATE UNIQUE INDEX "SupplyCase_tenantId_missionId_key" ON "SupplyCase"("tenantId", "missionId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplyCase_tenantId_projectId_id_key" ON "SupplyCase"("tenantId", "projectId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SupplyStep_reference_key" ON "SupplyStep"("reference");

-- CreateIndex
CREATE INDEX "SupplyStep_tenantId_projectId_caseId_idx" ON "SupplyStep"("tenantId", "projectId", "caseId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplyStep_caseId_stage_channel_key" ON "SupplyStep"("caseId", "stage", "channel");

-- CreateIndex
CREATE INDEX "AutomationRule_continuous_enabled_nextScanAt_idx" ON "AutomationRule"("continuous", "enabled", "nextScanAt");

-- AddForeignKey
ALTER TABLE "SupplyCase" ADD CONSTRAINT "SupplyCase_tenantId_projectId_fkey" FOREIGN KEY ("tenantId", "projectId") REFERENCES "Project"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplyCase" ADD CONSTRAINT "SupplyCase_tenantId_ruleId_fkey" FOREIGN KEY ("tenantId", "ruleId") REFERENCES "AutomationRule"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplyCase" ADD CONSTRAINT "SupplyCase_tenantId_missionId_fkey" FOREIGN KEY ("tenantId", "missionId") REFERENCES "AgentMission"("tenantId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplyStep" ADD CONSTRAINT "SupplyStep_tenantId_projectId_caseId_fkey" FOREIGN KEY ("tenantId", "projectId", "caseId") REFERENCES "SupplyCase"("tenantId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
