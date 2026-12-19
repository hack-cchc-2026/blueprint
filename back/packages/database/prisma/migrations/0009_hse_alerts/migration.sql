CREATE TABLE "HseAlert" (
  "id" TEXT PRIMARY KEY,
  "tenantId" TEXT NOT NULL REFERENCES "Tenant" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
  "projectId" TEXT,
  "projectName" TEXT,
  "constraintId" TEXT,
  "requestId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "folio" TEXT NOT NULL,
  "front" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "reporterId" TEXT,
  "reporterName" TEXT NOT NULL,
  "assigneeId" TEXT,
  "assigneeName" TEXT,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "acknowledgedById" TEXT,
  "acknowledgedByName" TEXT,
  "acknowledgedAt" TIMESTAMP(3),
  "resolvedById" TEXT,
  "resolvedByName" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "resolution" TEXT,
  FOREIGN KEY ("tenantId", "projectId") REFERENCES "Project" ("tenantId", "id") ON UPDATE CASCADE ON DELETE CASCADE,
  FOREIGN KEY ("tenantId", "projectId", "constraintId") REFERENCES "PlanningConstraint" ("tenantId", "projectId", "id") ON UPDATE CASCADE,
  FOREIGN KEY ("tenantId", "reporterId") REFERENCES "User" ("tenantId", "id") ON UPDATE CASCADE,
  FOREIGN KEY ("tenantId", "assigneeId") REFERENCES "User" ("tenantId", "id") ON UPDATE CASCADE,
  FOREIGN KEY ("tenantId", "acknowledgedById") REFERENCES "User" ("tenantId", "id") ON UPDATE CASCADE,
  FOREIGN KEY ("tenantId", "resolvedById") REFERENCES "User" ("tenantId", "id") ON UPDATE CASCADE,
  CHECK ("source" <> 'WEB' OR ("projectId" IS NOT NULL AND "assigneeId" IS NOT NULL AND "reporterId" IS NOT NULL)),
  CHECK ("status" IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
  CHECK (("status" = 'OPEN') = ("acknowledgedAt" IS NULL)),
  CHECK (("status" = 'RESOLVED') = ("resolvedAt" IS NOT NULL))
);

CREATE UNIQUE INDEX "HseAlert_tenantId_projectId_requestId_key" ON "HseAlert" ("tenantId", "projectId", "requestId");
-- Unassigned inbox reports belong only to the tenant. SQL NULLs are distinct.
CREATE UNIQUE INDEX "HseAlert_unassigned_key" ON "HseAlert" ("tenantId", "requestId") WHERE "projectId" IS NULL;
CREATE INDEX "HseAlert_tenantId_projectId_status_createdAt_idx" ON "HseAlert" ("tenantId", "projectId", "status", "createdAt");
