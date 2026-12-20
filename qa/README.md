# Destraba regression checks

## Run the full suite

Use Docker Compose, Node.js 22, the installed backend and frontend workspaces, and Playwright with Chromium. Run these commands from the repository root. If Playwright is installed outside the workspace, set `QA_PLAYWRIGHT` to its local `index.mjs` path.

```sh
(cd erp && npm test)
(cd back && npm test && npm run typecheck)
(cd front && npm test && npm run typecheck && npm run build)
sh qa/d03-upgrade.sh
FROM_MAIN=1 sh qa/d03-upgrade.sh
sh qa/dispatch-upgrade.sh
FROM_0008=1 sh qa/dispatch-upgrade.sh
FROM_0015=1 sh qa/dispatch-upgrade.sh
sh qa/regression.sh
sh qa/preproduction.sh
```

The [regression script](regression.sh) builds the current checkout and runs the original [HTTP suite](checks.mjs) on its own seed. It starts a second database for the domain and browser tests, assigns a temporary loopback port and tears down both stacks. The web proxy and disposable ERP console use separate loopback ports. The worker and model use local fixtures. The API has no production credentials. The [browser runner](regression-browser.mjs) uses a new context for every walkthrough and checks the event subscription headers. Screenshots go to a temporary directory.

| Workflow | Regression coverage |
| --- | --- |
| Navigation and assistant | [Desktop tabs, mobile commands, history, direct links and missing build assets](navigation-browser.mjs), [assistant workflows and access by role](assistant-browser.mjs) |
| Projects, team and sessions | [Browser](browser.mjs), [publication](d03-browser.mjs), [roles and revisions](d03.mjs), [database scope](d03-scope.cjs) |
| Project editor and inventory | [Concurrent edits, receipt retries, reservations and archived projects](projects.mjs), [delayed responses](workspace-browser.mjs), [repeated demo seed](projects-seed.mjs) |
| Dispatch | [Supplier matching, stale confirmations, retries and concurrent requests](dispatch.mjs), [internal, simulated and provider flows](dispatch-browser.mjs), [upgrade from 0007](dispatch-upgrade.sh) |
| Decisions and audit | [Two concurrent reviewers, stale proposals, retry keys, AI costs and signed entries](decisions.mjs), [server-backed approval and rejection](d04.mjs) |
| Delivery lifecycle | [Receipts, OC balance, split allocations, evidence and role checks](lifecycle.mjs), [CPM parity across tools](finance-parity.mjs) |
| Persistent history | [Concurrent replicas, 32 uploads, 52 calls, legacy JSON and a pending decision notice after restart](history-restart.mjs) |
| Weekly imports | [Inventory, dates, permissions and notification policy](weekly.mjs), [CSV, XLSX and project switching](weekly-browser.mjs) |
| Construction ERP | [Read-only order and stock preview, building-scoped WC creation](erp.mjs), [two browser apps and reload](erp-browser.mjs) |
| Automation and contacts | [Scope, recipients, simulated delivery, de-duplication, deadlines and reopening](automations.mjs), [editor and directory](automation-editor.mjs) |
| Voice, WhatsApp and safety | [Signed upgrade, transport separation, attachment controls, drafts and errors](communications-browser.mjs), [BullMQ reports, media authorization and five recipients](communications-signals.mjs) |
| Field operations | [Internal requests, receipts and stock](warehouse-browser.mjs), [safety lifecycle](hse-browser.mjs), [recovery after restart](hse-restart.mjs), [three mobile profiles at 320, 390 and 768 px](field-mobile.mjs) |
| Safety gates | [Blocking and signed release](hse-gates.mjs) across Lookahead, Gantt, weekly decisions, [receipts and verification](hse-follow-up.mjs), including simultaneous hazards on a single activity and a reassigned WBS, plus [real AI workflows](assistant.md) with role and company isolation |

The automation tests move database deadlines into the past and wait for the actual polling worker. The browser and HTTP checks exercise authenticated provider fixtures. Real delivery, live call audio, carrier behavior and model quality require separate provider testing.

## Construction ERP

Follow the [manual walkthrough](../README.md#probar-el-erp-de-construcción) to run both apps independently. The [local connection](../docker-compose.erp.yml) adds provider configuration to the API. The [regression override](erp.yaml) uses an isolated instance built from the [ERP app](../erp/README.md), a fresh network and a temporary browser port. It never attaches to the developer's ERP volume.

Destraba exposes `POST /api/v1/projects/:id/erp/preview` to tenant admins and operations managers of the configured active project. Use the normal Destraba bearer token. The multipart form accepts an optional `file` (CSV or XLSX up to 5 MiB). It returns the source, timestamp, items, order lines, optional units and, when supplied with a plan, shortages and unmatched materials. Query parameters and scenario overrides are rejected.

The [adapter](../back/api/src/integrations/erp/defontana.ts) authenticates server-side, reads products and orders and optionally retrieves planned units. Invalid data returns 502. Unavailability and timeouts return 503. Neither error falls back to local inventory.

Run `sh qa/regression.sh` for the HTTP and browser checks. The preview suite verifies tenant isolation and unchanged local records and outbound queues. Weekly uploads consult the provider for the configured project even when submitted by a project writer without catalog access. The tests keep the local stock at 5, set the ERP to 12, verify an 8-unit constraint and check that a second upload updates the same constraint. They also cover provider downtime, unknown items and resolution when the ERP covers demand. The browser suite creates a WC and changes receipts in the separate ERP, then verifies Destraba's results, outage handling and recovery. See [the ERP console](evidence/erp-app.png) and [the Destraba view](evidence/erp-cordillera.png).

## Upgrade and behavior notes

- Apply the database migrations before deploying the updated API. [0005](../back/packages/database/prisma/migrations/0005_qa_integrity/migration.sql) preserves prior decision amounts and tasks. It records duplicate folios in `PlanningDecision.legacyFolio` and renames the later receipts. Reconcile flagged costs with the original approvals. It also pauses extra starter copies and cancels duplicate active missions. Existing signed records stay intact.
- New rules start paused. A preview of an unsaved draft creates no rule or run. A manual launch processes at most three matches per project. Weekly events process the new shortages from that upload. Unconfirmed WhatsApp sends stop for review after 15 minutes. Groups remain read-only.
- The event stream now requires a bearer header. Real voice callbacks require `TWILIO_AUTH_TOKEN` and the matching HTTPS `PUBLIC_BASE_URL`. Set `VOICE_DEFAULT_TENANT_SLUG` to the active tenant receiving inbound calls. Voice and WhatsApp overrides are isolated by tenant and reset to the configured defaults at API restart.

## Historical baseline from 19 December 2026

**103 of 103 integration checks passed.** All 95 original checks ran again, including the nine that previously failed. Eight new checks cover registration validation, seed budgets, trimmed duplicates, dates, overnight shifts and assignment edits. The Playwright walkthrough, 24 backend tests, four frontend tests, builds and type checks passed.

[Original results](evidence/api-before.csv) · [Original retest](evidence/api-checks.csv) · [Browser checks](browser.mjs)

| Test area | Passed | Failed |
| --- | ---: | ---: |
| Health, login, dashboard visibility and token rotation | 22 | 0 |
| Registration, inventory and purchase orders | 10 | 0 |
| Projects, buildings and working hours | 24 | 0 |
| Team, assignments and account activation | 20 | 0 |
| WhatsApp transport, inbox and access controls | 17 | 0 |
| AI context, classification and permissions | 10 | 0 |

### Historical findings

- **Account switching.** A Litoral administrator opened a project draft in tab A. Tab B logged out and signed in as Andes. Tab A returned to login on logout, then loaded the Andes heading and workspace together. PostgreSQL contained zero projects with the draft code `TABS-QA`. A separate test checks a late inbox response and blocks a stale write before it reaches the network. Two tabs sharing an expired session now coordinate renewal where Web Locks are supported. [Before](evidence/01-tab-identity.png) · [After](evidence/05-tab-fixed.png)
- **Demo accounts.** The original shared password, shortcuts and automatic seeding remain enabled for testing by request. Verified all five local accounts and their project counts, budget accounts and WhatsApp permissions. The Andes test administrator can still access the linked phone. Keep this configuration private. Docker publishes web, API, PostgreSQL and Redis on loopback. The configured WhatsApp owner identifier is reserved during public sign-up.
- **Registration.** Typing a name updates its identifier, including accented names. Manual overrides persist. A single character produces a Spanish validation error. Both automatic and custom identifiers worked through sign-up. [Before](evidence/04-registration.png) · [After](evidence/07-registration-fixed.png)
- **Mobile.** Projects, team, WhatsApp and AI fit widths of 320, 390, 768, 1024 and 1280 CSS pixels. Checked both document and main panel widths. [Before](evidence/03-mobile.png) · [After](evidence/06-mobile-fixed.png)
- **Projects and team.** Duplicate project and building codes return 409 and keep drafts. Blank projects and duplicate assignments return 400. Failed role edits preserve existing permissions. Verified member creation, promotion, re-login, restricted access, deactivation and logout.
- **Schedules and budgets.** Invalid time, weekday, zone, holiday and zero-duration requests return 400. Overnight shifts pass. A new 11-floor building and 07:20–16:40 schedule persisted after reload. The initial project and every seeded project have seven budget accounts. Existing balances are preserved.
- **WhatsApp.** The live worker stayed connected. Live verification used status only. No live messages were sent. The isolated provider exercised direct and group inbound, deduplication, ignored self and status events, queue success, failure, duplicate-click prevention, draft handling and authorization. Separately stopping the simulated worker produced 503, disabled sending and preserved access to projects and the inbox. Restart and independent status and inbox recovery passed.
- **AI.** The local provider verified project and tenant scope, structured classification and the safety banner. Real model quality, live inbound and delivery to a real phone remain untested.

## Run the integration suite

From the repository root, run the following with Docker Compose. The internal network has no published ports. The database and Redis are disposable. The worker loads a fake client and never mounts a live profile.

```sh
docker compose -f qa/compose.yaml up --build --abort-on-container-exit --exit-code-from checks
docker compose -f qa/compose.yaml down
```

The checks service exits with code 1 on assertion failures. The [test cases](checks.mjs), [WhatsApp fixture](provider.cjs) and [model fixture](model.cjs) use synthetic data.

## Run the browser walkthrough

Use a fresh browser QA stack for each run. Only its web service is published on loopback. The browser checks require Playwright with Chromium available to Node. They verify the isolated origin and provider marker before exercising simulated sends.

```sh
docker compose -p destraba-browserqa -f qa/compose.yaml -f qa/browser.yaml up -d --build --wait web model worker
node --input-type=module <<'JS'
import { chromium } from 'playwright';
import browserQA from './qa/browser.mjs';
import planningQA from './qa/d04.mjs';
const browser = await chromium.launch();
try {
  console.log(await planningQA(await browser.newPage()));
  const context = await browser.newContext();
  console.log(await browserQA(await context.newPage()));
} finally {
  await browser.close();
}
JS
docker compose -p destraba-browserqa -f qa/compose.yaml -f qa/browser.yaml down
```

The live login and status checks and the separate worker stop and restart are excluded from these commands.

The [D04 walkthrough](d04.mjs) publishes a plan and imports a real shortage in a synthetic tenant. It checks keyboard navigation, signed and invalid costs, a simulated API outage and retry, decision receipts, permissions and responsive layouts from 320 to 1366 pixels.

## D03

Run from the repository root. Use the isolated QA stack with its temporary PostgreSQL filesystem. The API seeds on startup. Wait for health before running the seed a second time. The upgrade script uses a separate database to check migration from the previous schema, repeated deployment and the production demo guard.

```sh
sh qa/d03-upgrade.sh
FROM_MAIN=1 sh qa/d03-upgrade.sh
docker compose -p destraba-d03-qa -f qa/compose.yaml up --build -d --wait web
docker compose -p destraba-d03-qa -f qa/compose.yaml exec -T api npm run db:seed
docker compose -p destraba-d03-qa -f qa/compose.yaml exec -T api node < qa/d03-scope.cjs
docker compose -p destraba-d03-qa -f qa/compose.yaml exec -T api node --input-type=module < qa/d03.mjs
docker compose -p destraba-d03-qa -f qa/compose.yaml down
```

[Scope checks](d03-scope.cjs) exercise the Prisma extension and database constraints. [HTTP checks](d03.mjs) verify the three seeded projects, tenant separation, concurrent publication, exact amounts, version history, weekly approvals, delay calculations across revisions and role changes with the original token. Use a fresh stack for these checks, since the other walkthroughs create additional projects.

For the [browser check](d03-browser.mjs), use the isolated browser stack described above. Import `projectQA` from `./qa/d03-browser.mjs` and run `await projectQA(await browser.newPage(), 'http://127.0.0.1:55174')` in a fresh browser. The walkthrough creates a separate synthetic company, checks the editor and published view at five viewport widths, reloads the schedule, checks that a live refresh cannot overwrite a concurrent publication and verifies role edits and revocation. [Published schedule](evidence/d03-publication.png)

## Ensayo de una jornada completa

`sh qa/preproduction.sh` crea una instalación local con Docker Compose, redes internas, bases desechables y canales simulados. Usa una versión de Compose compatible con `!override`. El [recorrido](preproduction.mjs) empieza con los cinco accesos de prueba y pasa por el proxy web. Compara el ERP, registra la recepción y la entrega, modifica el Lookahead y comprueba que la Gantt siga intacta. Continúa con una alerta en vivo, consulta al asistente, seguimiento simulado de la OC y accesos de Litoral. Al final comprueba los folios en PostgreSQL y desmonta el entorno.

La [prueba de ERP](erp-browser.mjs) mide la navegación automatizada desde Obras hasta ver cantidades, orden y proveedor. La [prueba de terreno](field-mobile.mjs) reduce la altura disponible a 400 px al editar y revisa el foco y las zonas táctiles. Ambas pruebas usan Chromium. El tiempo de lectura de una persona, el teclado del dispositivo y las entregas a destinatarios reales quedan fuera de estas mediciones.

## Actualización desde la revisión 0008

- `FROM_0008=1 sh qa/dispatch-upgrade.sh` crea el esquema 0008 con una obra y dos órdenes ficticias. Restaura un archivo de `pg_dump` en otra base, ejecuta dos veces todas las migraciones del repositorio y verifica las columnas y saldos. Requiere Docker. La prueba usa PostgreSQL 16 y datos sintéticos.
- Para ensayar con datos anonimizados, usar `sh qa/anonymous-upgrade.sh /ruta/privada/postgres.dump` con un respaldo confiable de 0008 en formato `pg_dump -Fc`, guardado fuera del repositorio. La [prueba](anonymous-upgrade.sh) restaura en PostgreSQL 18 sin red externa, verifica las ocho migraciones y [proyecta diez tablas](anonymize-0008.sql) a una segunda base en memoria. Descarta la primera antes de ejecutar la imagen de API. Compara recuentos y filas de inventario, órdenes, planes y tareas después de cada una de dos ejecuciones. El respaldo original permanece en su ubicación privada.
- `sh qa/railway-contexts.sh HEAD` imprime el directorio temporal con los contextos Docker de `api`, `worker-wa` y `web`. Extrae una revisión de Git, sin incluir la configuración local. El contexto web incluye el paquete compartido que Docker Compose suministra por separado. Solo se debe construir o enviar el subdirectorio de cada servicio. El script no publica cambios.
- Antes de migrar, comprobar las sumas de los archivos SQL y restaurar un respaldo reciente de producción en una base aislada de la misma versión. Conservar también los planes y la biblioteca de Lookahead, la bitácora de voz y los adjuntos fuera del sistema de archivos efímero. La API lee el fichero anterior de Lookahead al iniciar si se monta en la ruta configurada. Evita sobrescribir un plan ya migrado.
- Verificar en ensayo las variables del entorno, los límites de voz, los proveedores simulados y las colas. Revisar el puerto de la API y el origen `API_UPSTREAM` de nginx. Aplicar las migraciones con `npm run db:migrate` en la imagen de API, comprobar los datos y actualizar API, worker y web en ese orden. Verificar salud, permisos, SSE y el proxy WSS. No repetir llamadas automáticamente.
- Para revertir, detener las escrituras del flujo afectado, preservar los eventos posteriores al respaldo y recuperar las imágenes compatibles. Revisar el arranque de cualquier versión previa para evitar un reinicio de la base ante un fallo de migración. Reconciliar los comprobantes antes de reanudar las operaciones.

## Continuous supply rehearsal

The [integration suite](continuous-supply.mjs) starts on the isolated QA network with two PostgreSQL clients and the fake WA worker. It runs across the same API restart as the history tests. The clock advances independently of the browser. The agents read a real plan, roles, OC, receipts and tasks in a disposable database. Fake network adapters capture the outbound destinations, inject natural replies and check legacy codes and write a voice history, including a late transcript. [Browser checks](continuous-supply-browser.mjs) exercise the editor and monitoring panel at 390 and 1440 pixels.

For a separate four-person rehearsal, run `sh qa/rehearse-supply.sh < "$PRIVATE_SCENARIO_FILE"` with a local, private JSON file outside Git. The script uses a unique Compose project, no project environment file, an internal network, a test model and a disposable database. It passes the directory through standard input, checks the four destinations and tears down the containers. All calls and messages are simulated. Never use this script to contact a live number.

The four required JSON keys are `FIELD_WORKER`, `WAREHOUSE_KEEPER`, `SUPPLIER` and `SITE_CHIEF`. Each contains a name and a distinct Chilean mobile number in the fields `name` and `phone`. Add a fifth key named `scenario` to change the worksite, material, order, shift, field feedback, warehouse count, supplier response or delivery quantities. The following example shows just the value of that key.

```json
{
  "project": "Edificio Alerce",
  "front": "Piso 2",
  "material": "Cerámicos esmaltados",
  "sku": "CER-07",
  "task": "Revestimiento de muros",
  "wbs": "REV-07",
  "weeklyRef": "SEM-07",
  "order": "OC-602",
  "required": 42,
  "stock": 8,
  "firstReceipt": 14,
  "firstGuide": "G-602-A",
  "secondGuide": "G-602-B",
  "fieldReply": "En el piso 2 faltan 34 unidades de cerámicos esmaltados para REV-07.",
  "warehouseReply": "Revisé la bodega. Tenemos 8 unidades disponibles.",
  "supplierReply": "Sí, confirmo la llegada de 34 unidades mañana entre las 13 y las 16.",
  "hours": [
    "07:30",
    "17:30"
  ],
  "deliveryWindow": [
    "13:00",
    "16:00"
  ]
}
```

This scenario expects 34 pending units, 20 after the first guide and zero after the second. A valid commitment requires a real date or an unambiguous relative date, a confirmed quantity with unit and a time or time window. Separate regression cases verify corrections, failed calls, unsupported claims, HSE, revocation and early receipts.
