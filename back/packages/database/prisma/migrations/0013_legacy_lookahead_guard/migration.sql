-- The existing building migration only keeps plans associated with a building.
-- Save the original revision, including plans for sites that have no buildings.
-- Keep the snapshot outside the application schema for recovery after deployment.
BEGIN;
LOCK TABLE "LookaheadState" IN SHARE ROW EXCLUSIVE MODE;
CREATE SCHEMA IF NOT EXISTS blueprint_recovery;
REVOKE ALL ON SCHEMA blueprint_recovery FROM PUBLIC;
CREATE TABLE blueprint_recovery.lookahead_before_buildings AS
SELECT s.*, to_jsonb(s) ? 'buildingId' AS already_scoped FROM "LookaheadState" s;
COMMIT;
