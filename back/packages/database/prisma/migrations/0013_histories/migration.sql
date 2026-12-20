CREATE TABLE "WeeklyUpload" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "planVersionNumber" INTEGER NOT NULL,
    "alertIds" TEXT[] NOT NULL,
    "payload" JSONB NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL,
    FOREIGN KEY ("tenantId","projectId","planVersionNumber")
        REFERENCES "PlanVersion" ("tenantId","projectId","versionNumber") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "WeeklyUpload_tenantId_projectId_planVersionNumber_key" ON "WeeklyUpload" ("tenantId", "projectId", "planVersionNumber");
CREATE INDEX "WeeklyUpload_tenantId_uploadedAt_idx" ON "WeeklyUpload" ("tenantId", "uploadedAt");
CREATE INDEX "WeeklyUpload_alertIds_idx" ON "WeeklyUpload" USING GIN ("alertIds");

CREATE TABLE "VoiceCall" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "projectId" TEXT,
    "requestId" TEXT,
    "requestedBy" TEXT,
    "transportMode" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "sequence" SERIAL NOT NULL,
    FOREIGN KEY ("tenantId","projectId")
        REFERENCES "Project" ("tenantId","id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "VoiceCall_tenantId_requestedBy_requestId_key" ON "VoiceCall" ("tenantId", "requestedBy", "requestId");
CREATE INDEX "VoiceCall_tenantId_transportMode_createdAt_idx" ON "VoiceCall" ("tenantId", "transportMode", "createdAt");

CREATE TABLE "DecisionNotification" (
    "decisionId" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "callMode" TEXT NOT NULL CHECK ("callMode" IN ('sim','real')),
    "whatsappMode" TEXT NOT NULL CHECK ("whatsappMode" IN ('sim','real')),
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    FOREIGN KEY ("tenantId","projectId","decisionId")
        REFERENCES "PlanningDecision" ("tenantId","projectId","id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "DecisionNotification_tenantId_projectId_decisionId_key" ON "DecisionNotification" ("tenantId", "projectId", "decisionId");
CREATE INDEX "DecisionNotification_status_availableAt_idx" ON "DecisionNotification" ("status", "availableAt");
