CREATE TABLE "LookaheadState" (
  "tenantId" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "payload" JSONB NOT NULL,
  PRIMARY KEY ("tenantId","projectId"),
  UNIQUE ("tenantId","planId"),
  FOREIGN KEY ("tenantId","projectId") REFERENCES "Project"("tenantId","id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "LookaheadLibrary" (
  "tenantId" TEXT PRIMARY KEY REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "version" INTEGER NOT NULL DEFAULT 1,
  "payload" JSONB NOT NULL
);
ALTER TABLE "HseAlert" ADD COLUMN "lookaheadConstraintId" TEXT;
