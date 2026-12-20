-- Maintain a current projection per building and one optional site-wide plan.
BEGIN;
ALTER TABLE "LookaheadState" DROP CONSTRAINT "LookaheadState_pkey";
ALTER TABLE "LookaheadState" ALTER COLUMN "buildingId" DROP NOT NULL;
ALTER TABLE "LookaheadState" DROP CONSTRAINT IF EXISTS "LookaheadState_tenantId_planId_key";
ALTER TABLE "LookaheadState" ADD CONSTRAINT "LookaheadState_pkey" PRIMARY KEY ("tenantId","planId");
CREATE UNIQUE INDEX "LookaheadState_tenantId_projectId_buildingId_key"
  ON "LookaheadState" ("tenantId","projectId","buildingId");
CREATE UNIQUE INDEX "LookaheadState_unassigned_project_key"
  ON "LookaheadState" ("tenantId","projectId") WHERE "buildingId" IS NULL;

-- A previously uploaded building ID takes precedence over the automatic first
-- building assignment. Restore project-only rows removed by the old migration.
INSERT INTO "LookaheadState" ("tenantId","projectId","planId","version","payload","buildingId")
SELECT r."tenantId", r."projectId", r."planId", r.version, r.payload, b.id
FROM blueprint_recovery.lookahead_before_buildings r
JOIN "Project" p ON p."tenantId" = r."tenantId" AND p.id = r."projectId"
LEFT JOIN "ProjectBuilding" b ON b."tenantId" = r."tenantId" AND b."projectId" = r."projectId"
  AND b.id = r.payload->>'buildingId'
WHERE NOT r.already_scoped
ON CONFLICT ("tenantId","planId") DO UPDATE
SET "buildingId" = EXCLUDED."buildingId", payload = EXCLUDED.payload
WHERE "LookaheadState".version = EXCLUDED.version;

-- Backfill the history before a replacement can supersede a legacy plan.
WITH revisions AS (
  SELECT s.*, COALESCE(NULLIF(s.payload->>'startDate',''), NULLIF(s.payload#>>'{tasks,0,plannedStart}',''),
    left(s.payload->>'uploadedAt',10), current_date::text) AS start_day,
    COALESCE((s.payload->>'horizonWeeks')::int,3) AS weeks,
    COALESCE((s.payload->>'startWeekNumber')::int,1) AS first_week
  FROM "LookaheadState" s
)
INSERT INTO "LookaheadPlan" ("id","tenantId","projectId","buildingId","buildingName","title",
  "sourceFilename","startDate","endDate","startWeekNumber","endWeekNumber","horizonWeeks",
  "status","uploadedBy","erpSummaryJson","tasksJson","createdAt","updatedAt")
SELECT "planId", "tenantId", "projectId", "buildingId", payload->>'buildingName',
  COALESCE(payload->>'title','Lookahead'), COALESCE(payload->>'sourceFilename','Lookahead'),
  start_day, COALESCE(payload->>'endDate',(start_day::date + 7*weeks - 1)::text),
  first_week, first_week + weeks - 1, weeks, COALESCE(payload->>'status','DRAFT'),
  COALESCE(payload->>'uploadedBy',''), COALESCE(payload->'erpSummary','{}'::jsonb),
  COALESCE(payload->'tasks','[]'::jsonb), COALESCE((payload->>'uploadedAt')::timestamptz, now()),
  COALESCE((payload->>'updatedAt')::timestamptz,now())
FROM revisions ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM blueprint_recovery.lookahead_before_buildings r
    LEFT JOIN "LookaheadState" s ON s."tenantId" = r."tenantId" AND s."planId" = r."planId"
    WHERE s."planId" IS NULL) THEN
    RAISE EXCEPTION 'Missing Lookahead revision after building migration';
  END IF;
END $$;
COMMIT;
