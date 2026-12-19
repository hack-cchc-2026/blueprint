-- Ejecutar exclusivamente dentro de anonymous-upgrade.sh con dos bases desechables.
-- Sólo las proyecciones indicadas llegan al ensayo. Los ID nuevos conservan las relaciones.
CREATE TEMP TABLE companies AS SELECT id, 't' || row_number() OVER (ORDER BY id) k FROM "Tenant";
CREATE TEMP TABLE people AS SELECT id, 'u' || row_number() OVER (ORDER BY id) k FROM "User";
CREATE TEMP TABLE sites AS SELECT id, 'p' || row_number() OVER (ORDER BY id) k FROM "Project";
CREATE TEMP TABLE resources AS SELECT id, 'r' || row_number() OVER (ORDER BY id) k FROM "ResourceItem";
CREATE TEMP TABLE versions AS SELECT id, 'v' || row_number() OVER (ORDER BY id) k FROM "PlanVersion";

-- El directorio /anon está en memoria dentro del contenedor PostgreSQL.
\copy (SELECT gen_random_uuid(), checksum, now(), migration_name, now(), applied_steps_count FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) TO '/anon/history'
\copy (SELECT k, k, 'Empresa ' || k, now() FROM companies) TO '/anon/tenants'
\copy (SELECT u.k, t.k, u.k || '@example.invalid', 'disabled', 'Persona ' || u.k, false, now() FROM "User" a JOIN people u USING (id) JOIN companies t ON t.id=a."tenantId") TO '/anon/users'
\copy (SELECT p.k, t.k, p.k, 'Proyecto ' || p.k, '{}', now() FROM "Project" a JOIN sites p USING (id) JOIN companies t ON t.id=a."tenantId") TO '/anon/projects'
\copy (SELECT t.k, u.k, a.role FROM "UserTenantRole" a JOIN people u ON u.id=a."userId" JOIN companies t ON t.id=a."tenantId") TO '/anon/memberships'
\copy (SELECT row_number() OVER (), t.k, u.k, p.k, a.role FROM "UserProjectRole" a JOIN people u ON u.id=a."userId" JOIN sites p ON p.id=a."projectId" JOIN companies t ON t.id=a."tenantId") TO '/anon/roles'
\copy (SELECT r.k, t.k, p.k, r.k, 'Recurso ' || r.k, a."resourceType", 'unidad' FROM "ResourceItem" a JOIN resources r USING (id) JOIN sites p ON p.id=a."projectId" JOIN companies t ON t.id=a."tenantId") TO '/anon/resources'
\copy (SELECT row_number() OVER (), t.k, p.k, r.k, a."onHandQty", a."reservedQty", a."availableQty" FROM "InventoryStock" a JOIN resources r ON r.id=a."resourceId" JOIN sites p ON p.id=a."projectId" JOIN companies t ON t.id=a."tenantId") TO '/anon/stocks'
\copy (SELECT row_number() OVER (), t.k, p.k, r.k, 'OC-' || row_number() OVER (), 'Proveedor QA', a."orderedQty", a."dispatchedQty", a."remainingQty", a."dispatchRequested" FROM "PurchaseOrder" a JOIN resources r ON r.id=a."resourceId" JOIN sites p ON p.id=a."projectId" JOIN companies t ON t.id=a."tenantId") TO '/anon/orders'
\copy (SELECT v.k, t.k, p.k, a."versionNumber", u.k, CASE WHEN a.kind IN ('BASE','REVISION','WEEKLY_UPLOAD') THEN a.kind ELSE 'OTHER' END, 'Plan ' || v.k, '{}', 1, a."isActive" FROM "PlanVersion" a JOIN versions v USING (id) JOIN sites p ON p.id=a."projectId" JOIN companies t ON t.id=a."tenantId" LEFT JOIN people u ON u.id=a."authorId") TO '/anon/plans'
\copy (SELECT row_number() OVER (), t.k, p.k, v.k, 'WBS-' || row_number() OVER (), 'Partida', a."durationDays", '[]', now() FROM "GanttTask" a JOIN versions v ON v.id=a."planVersionId" JOIN sites p ON p.id=a."projectId" JOIN companies t ON t.id=a."tenantId") TO '/anon/tasks'

\connect rehearsal
BEGIN;
\copy _prisma_migrations (id,checksum,finished_at,migration_name,started_at,applied_steps_count) FROM '/anon/history'
\copy "Tenant" (id,slug,name,"updatedAt") FROM '/anon/tenants'
\copy "User" (id,"tenantId",email,"passwordHash","fullName","isActive","updatedAt") FROM '/anon/users'
\copy "Project" (id,"tenantId",code,name,"workingHoursJson","updatedAt") FROM '/anon/projects'
\copy "UserTenantRole" ("tenantId","userId",role) FROM '/anon/memberships'
\copy "UserProjectRole" (id,"tenantId","userId","projectId",role) FROM '/anon/roles'
\copy "ResourceItem" (id,"tenantId","projectId",sku,name,"resourceType",unit) FROM '/anon/resources'
\copy "InventoryStock" (id,"tenantId","projectId","resourceId","onHandQty","reservedQty","availableQty") FROM '/anon/stocks'
\copy "PurchaseOrder" (id,"tenantId","projectId","resourceId","poNumber","supplierName","orderedQty","dispatchedQty","remainingQty","dispatchRequested") FROM '/anon/orders'
\copy "PlanVersion" (id,"tenantId","projectId","versionNumber","authorId",kind,label,"calendarJson","siteFixedDailyClp","isActive") FROM '/anon/plans'
\copy "GanttTask" (id,"tenantId","projectId","planVersionId","wbsCode",name,"durationDays","predecessorsJson","updatedAt") FROM '/anon/tasks'
COMMIT;
