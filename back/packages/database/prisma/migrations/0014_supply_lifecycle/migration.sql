BEGIN;
ALTER TABLE "PlanningConstraint"
  ADD COLUMN "slipKnown" BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN "estimateEvidence" TEXT,
  ADD COLUMN "supplyState" TEXT,
  ADD COLUMN "supplyKey" TEXT,
  ADD COLUMN "supplySku" TEXT,
  ADD COLUMN "slipBeforeReceipt" INTEGER,
  ADD COLUMN "notifiedAt" TIMESTAMP(3);
ALTER TABLE "ActionItem"
  ADD COLUMN "constraintId" TEXT,
  ADD COLUMN "commitment" TEXT,
  ADD COLUMN "promisedDate" TEXT,
  ADD COLUMN "completionEvidence" TEXT,
  ADD COLUMN "completedBy" TEXT,
  ADD COLUMN "completedAt" TIMESTAMP(3),
  ADD COLUMN "verificationEvidence" TEXT,
  ADD COLUMN "verifiedBy" TEXT,
  ADD COLUMN "verifiedAt" TIMESTAMP(3),
  ADD CONSTRAINT "ActionItem_tenantId_projectId_constraintId_fkey"
    FOREIGN KEY ("tenantId","projectId","constraintId")
    REFERENCES "PlanningConstraint" ("tenantId","projectId",id) ON DELETE NO ACTION ON UPDATE CASCADE;
CREATE INDEX "ActionItem_tenantId_projectId_constraintId_idx" ON "ActionItem" ("tenantId","projectId","constraintId");
UPDATE "ActionItem" a SET "constraintId"=d."constraintId" FROM "PlanningDecision" d
  WHERE a."tenantId"=d."tenantId" AND a."projectId"=d."projectId" AND a."decisionId"=d.id;
-- Historical weekly imports assigned two/three days without supporting evidence.
-- Keep the value and its version for review, preserve human-approved mitigations.
UPDATE "PlanningConstraint" c SET "supplyState" = CASE WHEN status='CONFIRMED' THEN 'AUTHORIZED' ELSE 'PENDING' END,
  "slipKnown" = status='CONFIRMED', "supplySku"="erpSku"
  WHERE "requiredQty" IS NOT NULL AND "shortageQty">0 AND status IN ('OPEN','CONFIRMED');
CREATE UNIQUE INDEX "PlanningConstraint_active_supply" ON "PlanningConstraint" ("tenantId","projectId","supplyKey")
  WHERE status IN ('OPEN','CONFIRMED');
COMMIT;
