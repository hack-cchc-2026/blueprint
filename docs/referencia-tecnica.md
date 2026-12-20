# Referencia técnica de dextraba

[Volver al README](../README.md) · [Configuración](#configuración) · [API](#api) · [Planificación](#publicar-un-plan-de-obra) · [ERP](#conectar-un-erp) · [WhatsApp](#vincular-whatsapp) · [Voz](#configurar-y-comprobar-la-voz) · [Migraciones](#migraciones-y-recuperación)

## Configuración

El [Compose principal](../docker-compose.yml) lee el archivo `.env` de la raíz. Puedes consultar todas las opciones en [`.env.example`](../.env.example). Los nombres de paquetes `@destraba/*`, servicios `destraba-*` y credenciales de demostración mantienen la ortografía original.

| Variable | Uso |
| --- | --- |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Compose arma la `DATABASE_URL` de la API con estos valores y el servidor interno `postgres:5432`. |
| `POSTGRES_PORT`, `REDIS_PORT` | Puertos del equipo local. La API usa la red interna de Docker. Mantén `REDIS_URL=redis://redis:6379` para el Redis incluido. |
| `API_PORT`, `WEB_PORT` | Puertos locales de la API y la web. Dentro de Docker la API escucha en `3000` y Compose calcula `CORS_ORIGIN` con `WEB_PORT`. |
| `JWT_ACCESS_SECRET` | Firma de tokens de acceso. Si falta, se genera una clave aleatoria al iniciar la API. |
| `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL` | Configuración de Vercel AI SDK + OpenAI |
| `WA_DEFAULT_TENANT_SLUG`, `WA_CLIENT_ID` | Constructora propietaria e identificador de la cuenta de WhatsApp |
| `WA_PROJECT_CODE` | Obra opcional para los mensajes entrantes de la cuenta |
| `NODE_ENV`, `AUTO_SEED_DEMO` | Por defecto `production` y `false`. Solo `demo` y `test` admiten `true`. |
| `SEED_CHILE_MVP` | Con `true` agrega una cuarta obra al conjunto de prueba. Al volver a `false` se mantienen las obras creadas. |
| `WA_TRANSPORT`, `VOICE_TRANSPORT`, `EMAIL_TRANSPORT` | Usa `sim` para simular cada canal. La plantilla viene con los tres en `real`. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Clave y remitente para el correo real vía Resend. |
| `ERP_*` | Proveedor, URL, credenciales, empresa, obra y bodega del ERP opcional. |

Después de cambiar el archivo, ejecuta `docker compose up -d --wait web` para aplicar los valores a la API. Si usas WhatsApp real, incluye también `worker-wa`. En `/dev-test`, la administración puede cambiar el modo de voz y WhatsApp para su constructora hasta que se reinicie la API.

### Datos de prueba

La [semilla](../back/packages/database/prisma/seed.ts) se ejecuta después de las migraciones si `AUTO_SEED_DEMO=true`. La API rechaza esa combinación fuera de `demo` o `test` y bloquea las sesiones de prueba si la demo está desactivada. Puedes repetir `docker compose exec api npm run db:seed` en una base de prueba migrada. Conserva los datos existentes y los cargos revocados.

El atajo `npm run demo` desde `back/` activa la demo y la semilla, pero levanta todos los servicios, incluido `worker-wa`, con la configuración local de canales. Para usar solo los simuladores sigue el [inicio rápido](../README.md#cómo-levantar-el-proyecto-con-docker).

### Compilación y procesos

La compilación de `front/` necesita la carpeta `back/packages/shared/src` del mismo repositorio. Docker Compose la incluye mediante `additional_contexts`. Para una compilación web independiente usa `docker buildx build --build-context shared=./back/packages/shared/src ./front` desde la raíz.

El [proxy de nginx](../front/nginx.conf) reenvía `/api/` a `api:3000` dentro de Compose. Si ejecutas el worker fuera de Docker, define `PUPPETEER_EXECUTABLE_PATH` con la ruta al navegador instalado y usa la misma configuración de Redis y WhatsApp en ambos procesos. `REDIS_URL` tiene prioridad sobre `REDIS_HOST` y `REDIS_PORT`.

## API

La sesión identifica a la constructora por `tenantId`. Las operaciones de obra también validan los cargos del usuario. La API usa [Prisma y PostgreSQL](../back/packages/database/prisma/schema.prisma).

### [Sesiones](../back/api/src/auth/) y [usuarios](../back/api/src/users/)

- `POST /api/v1/auth/login` — inicio de sesión con `bcryptjs` + JWT Access Token + Refresh Token rotado en PostgreSQL.
- `POST /api/v1/auth/register-tenant` — registro de nueva constructora con usuario administrador y obra inicial.
- `POST /api/v1/auth/refresh`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`.
- Roles de constructora (`TENANT_ADMIN`, `OPERATIONS_MANAGER`, `MEMBER`) y roles por obra (`SITE_ADMIN`, `SITE_CHIEF`, `FIELD_CHIEF`, `MACHINERY_CHIEF`, `BIM_COORDINATOR`, `HSE_OFFICER`, `WAREHOUSE_KEEPER`, `PROCUREMENT`, `OPERATOR`, `AUDITOR_ITO`).
- `GET /api/v1/users`, `POST /api/v1/users`, `PATCH /api/v1/users/:id/roles` protegidos por `JwtAuthGuard` y `RolesGuard`.
- `PATCH /api/v1/users/:id/notifications` modifica las preferencias de avisos.

### [Obras, edificios y bodega](../back/api/src/projects/)

- `GET /api/v1/projects`, `POST /api/v1/projects` (con 7 cuentas presupuestarias y horario laboral por defecto `Lun–Vie 08:00–18:00`, `America/Santiago`).
- `POST /api/v1/projects/:id/buildings` (`1 Obra → N Edificios` compartiendo presupuesto, bodega y órdenes de compra).
- `PATCH /api/v1/projects/:id` cambia el nombre y el gasto fijo diario en CLP. Las versiones publicadas de planificación mantienen su gasto histórico.
- `PATCH /api/v1/projects/:id/buildings/:buildingId` cambia código, nombre o pisos (1 a 120). `DELETE` en la misma ruta elimina el edificio y conserva presupuesto, bodega y órdenes de la obra.
- `PATCH /api/v1/projects/:id/working-hours` permite seleccionar de uno a siete días distintos y el inicio y fin de la jornada. Conserva los campos omitidos, incluidos los feriados y la zona horaria.
- El editor envía `expectedUpdatedAt` con el último `updatedAt` de la obra o del edificio en los cambios de datos y horario. Al eliminar un edificio se envía en la URL. Si otra persona guardó cambios, la API devuelve 409 para que revises la versión actual.
- `POST /api/v1/projects/:id/material-receipts` registra una entrada positiva de hasta tres decimales. Permite crear un material con código, nombre y unidad o elegir uno existente de la obra. Suma la cantidad al stock físico y disponible y conserva las reservas. Si se pierde la respuesta, repite la misma solicitud con el mismo `idempotencyKey` (UUID) para recuperar el comprobante sin sumar dos veces.
- `GET /api/v1/projects/:id/purchase-orders/:orderId/dispatch-preview` devuelve el contacto, número, texto, modo y versión de la vista previa de WhatsApp o el motivo por el que no está disponible.
- `PATCH /api/v1/projects/:id/purchase-orders/:orderId/dispatch-request` registra la solicitud por el saldo confirmado (`expectedRemainingQty`). Con `whatsapp` se validan `contactId`, `phone`, `message`, `transportMode` y `previewVersion` contra la vista previa. Sin ese objeto se conserva el registro interno. Ninguna opción modifica el stock ni el saldo de la orden.
- `GET` y `POST /api/v1/projects/:id/internal-dispatches` consultan y crean solicitudes internas. Para actualizar una solicitud usa `PATCH /api/v1/projects/:id/internal-dispatches/:requestId`.

### [Asistente y clasificación](../back/api/src/ai/)

La API usa Vercel AI SDK (`ai` y `@ai-sdk/openai`). Para habilitar la interpretación de instrucciones libres configura `OPENAI_API_KEY` y un modelo disponible en tu cuenta. Revisa qué contexto recibe el modelo en la [guía del asistente](asistente.md#contexto-y-configuración).

- `GET /api/v1/ai/status` — estado de configuración de OpenAI.
- `POST /api/v1/ai/ask` — consulta en lenguaje natural sobre obras, edificios, bodega, órdenes de compra y mensajes recientes de la constructora (`generateText`).
- `POST /api/v1/ai/classify` — clasificación estructurada de avisos de obra en 4M + detección de riesgo crítico HSE (`generateObject` + Zod).
- `POST /api/v1/ai/plan` propone una operación del catálogo del asistente. `POST /api/v1/ai/automation-draft` prepara un borrador de regla.

### [Planificación](../back/api/src/planning/)

- `GET /api/v1/planning/portfolio` consulta las obras visibles para el usuario.
- `GET /api/v1/planning/projects/:id` devuelve la primera y la última publicación, las cuentas y el permiso de publicación.
- `POST /api/v1/planning/projects/:id/plans` recibe [Publication](../back/packages/shared/src/planning/publication.ts) y `expectedVersion` (0 al crear la base). Los pesos son cadenas de enteros y la tasa usa punto decimal. Los datos inválidos reciben una respuesta 422. La publicación incluye calendario, horario de referencia, costo diario, corte, tasa y partidas. Se registra la autoría en la misma transacción. Si otro usuario ya publicó, la API responde 409. Guarda tus cambios pendientes aparte y vuelve a cargar la obra antes de intentarlo de nuevo.
- `POST /api/v1/planning/lookahead/upload` carga un plan Lookahead en CSV o XLSX. `POST /api/v1/planning/weekly/upload` carga el plan semanal. Para revisar sin publicar usa `POST /api/v1/planning/weekly/review`. Solo quien administra la obra puede iniciar avisos con `autoDispatch=true`. Consulta [permisos, recepciones y seguimiento](seguimiento-de-obra.md).
- `POST /api/v1/planning/projects/:id/simulate` calcula escenarios. `POST /api/v1/planning/projects/:id/decisions` registra decisiones.

### Seguimiento de Lookahead

La carga admite `buildingId` y `startDate` opcionales. Usa números de semana del 1 al 53. Un archivo con las semanas 21, 22 y 24 incluye la semana 23 vacía. Con `GET /api/v1/planning/lookahead/plans?projectId=…` se obtienen las revisiones vigentes de la obra y de sus edificios, con la más reciente primero. Añade `buildingId` para ver el historial de ese edificio. Editar una revisión anterior conserva la vigente.

Bajo `/api/v1/planning/lookahead/plans/:planId` se puede operar sobre una revisión concreta.

- Usa `POST tasks/:taskId/automations` y `PATCH tasks/:taskId/automations/:id` para preparar las gestiones antes de activar el plan.
- Con `POST activate` se inicia una misión por gestión habilitada. `POST checkin` recibe `week` como posición dentro del plan. El valor 1 corresponde a la primera semana, por ejemplo la 21. Repetir la activación o el cierre de una misma semana evita un segundo envío.
- Ambas operaciones requieren administración de obra, operaciones o administración de empresa. Por defecto se simulan. Para enviar en vivo hay que indicar `transportMode: "real"` con el canal habilitado dentro del horario de la obra. La activación se registra una vez por revisión, por lo que para pasar de una simulación a un envío real se debe cargar una revisión nueva.
- Usa `PATCH tasks/:taskId/completion` con `completionStatus: "DELAYED"`, `delayReason` y `moveToNextWeek: true` para reprogramar una partida.

Consulta `GET /api/v1/planning/lookahead/control?projectId=…&planId=…` para revisar avance por semana, restricciones, gestiones y cierres. La estimación del atraso aplica el costo fijo diario de la obra una vez por día de desplazamiento, aunque se solapen varias partidas.

## Publicar un plan de obra

1. Inicia la aplicación con `NODE_ENV=production` y `AUTO_SEED_DEMO=false`. Si tu archivo `.env` anterior activaba la semilla, desactívala antes de arrancar. Configura contraseñas propias y un `JWT_ACCESS_SECRET` privado. Usa una base separada para la demostración.
2. En **Crear constructora**, el primer usuario recibe la administración de la empresa y de la obra inicial. Para otras obras, un administrador de constructora puede abrir **Equipo y permisos → Editar obras**, asignar **Administrador de Obra** y guardar los cargos. Puede quitar un cargo en el mismo formulario.
3. En **Planificación → Gantt y presupuesto**, abre la obra y elige **Crear línea base**. Ingresa fecha inicial, corte, costo diario, partidas con su código WBS, duraciones en días corridos y predecesoras. La UF es opcional y requiere fuente. Al cambiar el corte se solicita de nuevo la tasa. Sin tasa, se calcula solo en CLP.
4. Publica la primera versión. Con **Nueva versión** puedes ajustar plazos o costos. La carta Gantt conserva la base y muestra el plazo vigente. **Actualizar** vuelve a consultar el servidor. El sobrecosto proyectado de una obra real usa los días adicionales y el costo fijo diario vigente. Las decisiones aprobadas se incluyen en la exposición total. Los saldos leen las cuentas guardadas y distinguen valores desconocidos de ceros.

La gerencia y la administración de constructora pueden consultar toda la cartera activa. Los demás usuarios ven sus obras asignadas. Solo quien tiene el cargo de administrador de obra (`SITE_ADMIN`) publica y resuelve decisiones en su obra. La API comprueba las asignaciones en cada solicitud, aunque el token sea anterior al cambio. La vista abierta se actualiza al navegar, recargar o pulsar **Actualizar**. El auditor solo consulta.

El motor usa días corridos. El horario de la obra queda registrado para trazabilidad. No se descuentan festivos. Los compromisos y gastos se consultan desde las cuentas disponibles. Este formulario edita el plan y su costo diario.

Las restricciones quedan asociadas a la versión publicada al recibir el reporte. Una revisión que ya incorpora una demora conserva la fecha mínima original. Los reportes anteriores a la primera publicación usan la línea base. Si el código WBS no coincide con una partida, la traba queda visible y fuera del pronóstico. Para los datos antiguos se toma la última publicación existente en la fecha de creación del reporte. Si falta la fecha inicial de un plan importado o sus partidas son inválidas, la cartera sigue mostrando las demás obras e indica cuál requiere revisión.

Las aprobaciones y descartes semanales requieren el rol de administrador de la obra. Las llamadas con obra se filtran por los permisos actuales. Solo la administración de la constructora puede consultar llamadas de la empresa que se guardaron sin identificador de obra.

[Pruebas de aislamiento y actualización](../qa/README.md#d03) · [Captura de una publicación de prueba](../qa/evidence/d03-publication.png)

## Motor de planificación y costos

El ejemplo usa un caso de prueba distinto de Conjunto Cordillera. Aquí la partida del acero está en la ruta crítica y la medida recupera dos días de entrega. El beneficio proyectado es de $2.000.000.

Con las dependencias de `back/` instaladas, ejecuta este ejemplo desde la raíz. Usa los [datos ficticios de Norte](../back/packages/shared/src/fixtures/norte.ts) sin conectarse a PostgreSQL, Redis, WhatsApp ni IA.

```sh
cd back
npm run build --workspace=@destraba/shared
node --test test/d02-*.test.cjs
node <<'JS'
const { schedule, simulate } = require('@destraba/shared');
const { norteFixture } = require('@destraba/shared/dist/fixtures/norte');
const { input, steel, express } = norteFixture();
console.log(schedule(input.baseline).criticalWbs); // A, B, D
const result = simulate({ ...input, constraints: [steel], intervention: express });
if (result.status === 'FORECAST') {
  console.log(result.withoutAction.totalClp, result.totalClp, result.projectedBenefitClp);
  // 3600000 1600000 2000000
}
JS
```

- [`schedule(plan)`](../back/packages/shared/src/planning/contracts.ts) usa días corridos, fechas locales `AAAA-MM-DD`, intervalos `[inicio, fin)` y relaciones fin a inicio sin desfase. La duración cero representa un hito. Para una tarea comenzada, los días restantes se cuentan desde el inicio de `statusDate`. Para una terminada se conserva su fin real exclusivo. Las fechas tardías y holguras son analíticas y no modifican los hechos.
- [`simulate(input)`](../back/packages/shared/src/finance/contracts.ts) compara una línea base y un plan vigente de la misma obra. El código que invoca la función debe comprobar los permisos y seleccionar los datos de esa obra. Cada restricción confirmada aporta una fecha mínima absoluta. Para simular una recuperación se necesita la versión citada en la base o el vigente. Las restricciones verificadas dejan de afectar el cálculo. Una compuerta sin fecha o partida devuelve `BLOCKED` y montos nulos. Las demás restricciones incompletas aparecen en `unmodeledConstraintIds`.
- Los costos son cadenas de pesos enteros. `approvedCosts` incluye una entrada por decisión y `actualCostClp` sustituye el costo estimado cuando se conoce el total real. La intervención propuesta debe ser nueva. El beneficio es proyectado y puede ser negativo. `budgetBalanceClp` exige el compromiso abierto y devuelve `null` si falta un monto.
- La función recibe la tasa en pesos por UF con fecha y fuente. Si falta o corresponde a otra fecha, `ufStatus` devuelve `PENDING` y se conserva el cálculo en CLP. `clpToUf` redondea a dos decimales y `ufToClp` al peso, con mitades alejadas de cero.
- Las entradas mal formadas producen `ZodError`. Un ciclo, una referencia inexistente, versiones contradictorias o una recuperación imposible producen `RangeError`.

## Conectar un ERP

Para probar desde cero, sigue la [demo con el ERP desechable](../README.md#probar-el-erp-de-construcción). Si quieres conservar las recepciones entre sesiones, puedes levantar [Cordillera ERP](../erp/README.md) con su propio volumen y conectar una instancia de prueba de dextraba. Ejecuta desde la raíz en Bash o Zsh.

```sh
docker compose --env-file /dev/null -f erp/compose.yaml up --build -d --wait

QA_UI_PORT=55285 docker compose --env-file /dev/null -p blueprint-erp-qa \
  -f qa/compose.yaml -f qa/browser.yaml -f docker-compose.erp.yml \
  up --build -d --wait web worker model
```

1. En [Cordillera ERP](http://127.0.0.1:3910/), crea `WC-402` en el piso 4 del Edificio Sur. El Edificio Norte ya tiene `WC-401`.
2. En [dextraba](http://127.0.0.1:55285/erp), entra con la cuenta de demo de administración de Andes (`admin@andes.cl`) o gerencia (`gerencia@andes.cl`). Abre **Abastecimiento ERP** y comprueba la bodega, la OC-412 y las unidades por edificio.
3. Adjunta el [CSV de Cordillera](../datasets/planificacion-semanal-cordillera.csv) o su [versión Excel](../datasets/planificacion-semanal-cordillera.xlsx). Pulsa **Comparar con plan**. Con 5 WC recibidos de 20 faltan 15. Cambia el total acumulado a 12 en el ERP y vuelve a comparar para ver que faltan 8.
4. Activa la caída en el ERP y vuelve a consultar. dextraba informa el error sin mostrar resultados parciales. Desactívala y repite la consulta.

La comparación de **Abastecimiento ERP** es de solo lectura. Para generar trabas, usa [Trabas y Decisiones](http://127.0.0.1:55285/trabas), elige la obra y pulsa **Subir plan** con el CSV o Excel adjunto. Cada carga consulta directamente el stock y las órdenes del ERP configurado para la obra. El archivo permanece en dextraba. Las obras sin conexión configurada siguen usando el inventario local.

- Con 12 WC disponibles para 20 requeridos, la carga registra una traba de 8 unidades en `SEM-01` con la OC-412. El saldo pendiente de recepción no cuenta como stock. Los avisos requieren autorización explícita en esa carga y siguen las reglas habilitadas.
- La asignación consume el stock por fecha de inicio. Usa el SKU o el nombre exacto del artículo. Si el archivo incluye ambas columnas, se usa el SKU. Las partidas sin coincidencia quedan señaladas para revisión, sin generar faltantes ficticios.
- Si vuelves a subir el plan, se actualiza la traba del mismo material y partida. Con disponibilidad suficiente, se cierra la traba abierta del ERP que mantiene la misma referencia de planificación y no tiene decisiones. Esta conciliación ocurre al cargar el plan.
- Si falla la consulta al ERP, dextraba rechaza la carga antes de guardar una versión, crear trabas o iniciar avisos. Restablece la conexión y reintenta.

El [complemento de conexión local](../docker-compose.erp.yml) conecta solo la API de dextraba a la red del ERP. Puedes omitirlo para ejecutar dextraba sin ERP. Para otro proveedor compatible configura las variables de [la plantilla](../.env.example) en el backend. El [adaptador](../back/api/src/integrations/erp/defontana.ts) implementa un subconjunto de la [API de Defontana Chile](https://defontana.atlassian.net/wiki/spaces/CDAV2/pages/1168244737/API%2BREST%2BINTEGRACI%2BN%2B-%2BDOCUMENTACI%2BN%2BCHILE). La lectura de unidades es opcional y propia del simulador. La compatibilidad con una cuenta real queda sin validar.

Para detener la demo y descartar la base temporal de dextraba, ejecuta lo siguiente. El volumen del ERP conserva las recepciones y los WC.

```sh
docker compose --env-file /dev/null -p blueprint-erp-qa -f qa/compose.yaml -f qa/browser.yaml -f docker-compose.erp.yml down
docker compose --env-file /dev/null -f erp/compose.yaml down
```

## Crear una automatización con tus palabras

En **Automatizaciones → Describir regla**, selecciona la obra y escribe qué debe pasar y qué acción quieres. Por ejemplo, «Cuando una OC lleve 3 días de atraso, avisa por WhatsApp a Adquisiciones». Los ejemplos se interpretan en el navegador. Para otras instrucciones, la API usa el modelo configurado con `OPENAI_API_KEY`. Evita incluir credenciales.

Pulsa **Generar vista previa**. Puedes editar cada paso, cambiar la obra y el horario en **Ajustes** o volver a **Editar instrucción** para generar otro borrador. **Simular** permite revisar las coincidencias sin enviar mensajes ni registrar una ejecución. **Descartar** vuelve a la galería sin crear la regla. **Guardar** la deja pausada hasta que decidas activarla.

## Vincular WhatsApp

Para vincular una cuenta real, usa una instalación privada sin accesos de prueba, configura `WA_TRANSPORT=real` y revisa los dos primeros pasos antes de levantar el worker. Para mantener la demo local, deja los tres canales en `sim`.

Cada despliegue vincula **una cuenta de WhatsApp de trabajo a una constructora**. El worker recibe mensajes directos y de grupo con texto, imágenes, audios/notas de voz y documentos PDF (hasta 10 MB) de esa cuenta. Cuando `OPENAI_API_KEY` está configurada, la API guarda el archivo en el volumen `wa_media` y genera automáticamente una descripción de imagen, transcripción de audio o resumen de PDF, dejándolo visible en la bandeja y disponible para el asistente IA. Usa un teléfono dedicado. Evita vincular una cuenta personal o una cuenta real con los accesos de demostración habilitados.

1. Configura `WA_DEFAULT_TENANT_SLUG` con el identificador de una constructora activa. La semilla usa `andes`. El identificador configurado queda reservado y no puede solicitarse desde el registro público. El teléfono del remitente solo identifica a una persona dentro de esa constructora.
2. Si el teléfono corresponde a una obra, configura `WA_PROJECT_CODE` con su código exacto, por ejemplo `CORD-01`. Los integrantes ven solo los mensajes de sus obras asignadas. Si el código queda vacío, una respuesta directa con la referencia única del seguimiento y el teléfono esperado se vincula a su obra. Los demás mensajes quedan en la bandeja de administración y operaciones. Si el código es incorrecto, el trabajo falla y se reintenta sin reasignarlo a otra obra.
3. Ejecuta `docker compose up --build -d --wait web worker-wa`. Ingresa con la cuenta de administración de la constructora, abre **WhatsApp → Vincular WhatsApp** y escanea el QR desde **Dispositivos vinculados** en el teléfono de trabajo. La sesión se conserva en el volumen `wwebjs_auth`.
4. Con la cuenta conectada, administración y operaciones eligen la obra del mensaje y un número con código de país. `PENDING` indica que el trabajo sigue en cola. `SENT` acredita aceptación y solo `delivered=true` indica un acuse del dispositivo disponible al enviar. Ante `UNKNOWN` revisa la conversación antes de repetir el envío. `FAILED` identifica un rechazo previo al envío. Si se pierde la conexión, el borrador queda en la pantalla para esa conversación, obra y modo.
5. Con `NODE_ENV=demo` la API restringe la vinculación de WhatsApp y los envíos reales de WhatsApp y correo. Usa `WA_TRANSPORT=sim` y `EMAIL_TRANSPORT=sim`. Para probar entregas reales, usa una instalación de acceso privado, cuentas autorizadas y un teléfono de trabajo dedicado.

El estado de conexión vence a los 30 segundos si el worker deja de actualizarlo. Ante una desconexión, el worker intenta iniciar de nuevo el cliente. Para diagnosticar problemas usa `docker compose logs -f worker-wa api`.

**Al actualizar desde la versión inicial**, deja terminar los envíos antes de reconstruir la API y el worker juntos. Los perfiles, las colas y el estado de Redis ahora se separan por constructora y cliente. Hay que volver a vincular el teléfono una vez. Los trabajos de las colas antiguas no se reproducen automáticamente. Los mensajes ya guardados en PostgreSQL conservan su asignación original.

[El worker](../back/worker-wa/) ejecuta `whatsapp-web.js` por separado, sin acceso a Prisma. Publica el estado y el QR en Redis, procesa la cola BullMQ `wa-out` y reenvía los mensajes entrantes a `wa-in`.

Rutas del [servicio de WhatsApp](../back/api/src/whatsapp/) bajo `/api/v1/whatsapp`

- `GET /status`, `POST /mode`, `POST /send` y `GET /send/:jobId`.
- `GET /messages` y `GET /messages/:eventId/media`.

## Solicitar despacho por WhatsApp

1. En **Contactos**, vincula un proveedor activo con teléfono internacional. El nombre del proveedor en el ERP (o la empresa si no hay nombre ERP) debe coincidir con el de la orden. Se da prioridad a los contactos de la obra. Ante coincidencias ambiguas, corrige el directorio antes de enviar.
2. En **Obras y Edificios → Solicitar despacho**, revisa el saldo. Elige **Solo registro interno** para dejar constancia y contactar al proveedor por separado. Para enviar un mensaje, elige **Enviar por WhatsApp al proveedor** y revisa el contacto, el número y el texto. **Confirmar y enviar WhatsApp** inicia el envío inmediato, incluso fuera del horario laboral.
3. **WhatsApp enviado** indica que el canal aceptó el mensaje. La fecha y la cantidad siguen pendientes de confirmación del proveedor. Consulta las respuestas en **WhatsApp**. Si falla el envío, revisa el contacto y la conexión antes de reintentar. Si el resultado es incierto, verifica el chat para evitar duplicados.
4. **Simular WhatsApp** conserva la orden pendiente y no contacta al proveedor. La plantilla de **Automatizaciones** para órdenes sin despacho o atrasadas gestiona el seguimiento por separado. El envío directo no ejecuta la plantilla ni inicia llamadas.

La migración `0006_dispatch_whatsapp` guarda el estado y el identificador del envío en la orden. Si ya se aplicó `0007_mission_delivery`, ejecuta igualmente `npm run db:migrate` en `back/`. Al reiniciar, la API consulta el resultado de los envíos pendientes sin volver a enviarlos. Para comprobar el flujo con un proveedor ficticio, consulta las [pruebas de regresión](../qa/README.md).

## Configurar y comprobar la voz

Las llamadas por Twilio usan **GPT Live 1.2** (`gpt-live-1.2`) con `/v1/live/sessions` y audio PCMU a 8 kHz. El puente fija el modelo de audio e ignora las variables anteriores `OPENAI_REALTIME_MODEL` y `OPENAI_LIVE_MODEL`. La variable `OPENAI_REALTIME_VOICE=coral` solo elige el timbre. El resumen y el cierre con `end_call` se delegan a `OPENAI_LIVE_BACKEND_MODEL=gpt-6-luna` mediante Responses. La clave debe tener acceso a ambos modelos. Revisa el costo de ambos con tu proveedor. El modo `sim` conserva el simulador de texto.

1. En el **servicio API** configura `VOICE_TRANSPORT=real`, `TWILIO_ACCOUNT_SID` (AC…), `TWILIO_API_KEY_SID` (SK…), `TWILIO_API_KEY_SECRET`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` en E.164 y `OPENAI_API_KEY`. La clave de API y el número emisor deben pertenecer a la misma cuenta de Twilio. El token de esa cuenta valida la firma de los webhooks. `TWILIO_TWIML_APP_SID` es opcional.
2. Usa como `PUBLIC_BASE_URL` el origen HTTPS público, sin ruta ni parámetros. El proxy debe conservar la firma de Twilio, la consulta y la ruta al reenviar los POST a `/api/v1/voice/incoming` y `/api/v1/voice/callback`, y permitir WSS en `/api/v1/voice/media-stream`. Para recibir llamadas externas indica la constructora en `VOICE_DEFAULT_TENANT_SLUG`. Los cambios de modo en la interfaz son por constructora y se restablecen al reiniciar la API.
3. **Solo para un ensayo autorizado** en una instalación con cuentas demo, configura en la API `VOICE_ALLOWED_DESTINATION` con el destino E.164 y `VOICE_TRIAL_KEY` con una llave aleatoria privada de al menos 32 caracteres. En una instalación privada deja ambos campos vacíos para el uso habitual. Si defines cualquiera de ellos, se activa la restricción del ensayo. La administración puede verificar la llave en **Llamadas** o `/dev-test`. La pantalla la conserva en memoria hasta salir del panel. La API la recibe en el encabezado `X-Voice-Trial-Key`, nunca como parámetro de URL.
4. Comprueba el modo y los campos de configuración en `GET /api/v1/voice/status`. Solo `canCall=true` permite iniciar un intento desde esa pantalla. En el ensayo, conversa sobre una obra ficticia. El asistente pregunta por el avance, profundiza en los bloqueos según las respuestas y contrasta el próximo paso. Puedes corregir el resumen, hacer preguntas y despedirte cuando quieras. Cada llave habilita **un solo intento**, de hasta tres minutos, incluso si se pierde la respuesta o Twilio rechaza la llamada. La reserva queda en PostgreSQL y la aplicación rechaza un segundo intento con la misma llave. Retira los dos valores al concluir el ensayo.
5. Ante un corte de red consulta el historial antes de repetir la llamada. `call.created` acredita la aceptación, `stream.start` y `ws.open` el establecimiento de las conexiones. `audio.received` y `audio.sent` registran el primer paquete en cada sentido. Comprueba además las dos voces en la transcripción, el acuse del interlocutor y el estado de cierre. PostgreSQL conserva el historial por constructora y obra. Las réplicas comparten el estado persistido y la consulta respeta el modo y los permisos vigentes. `VOICE_LOG_PATH` y `WEEKLY_PLAN_LOG_PATH` sirven para importar historiales anteriores al iniciar la API.

En el objetivo del ensayo puedes escribir «Preguntar por disponibilidad y plazos de cerámicos, sin asumir cantidades». El agente se presenta como asistente de IA, declara que es una prueba sin pedido y pide una orientación sobre tiempos. Una estimación no confirma un despacho.

## Migraciones y recuperación

Antes de actualizar una instalación existente, detén las escrituras y guarda un respaldo de PostgreSQL. El contenedor de la API ejecuta `npm run db:migrate` al iniciar. También puedes ejecutarlo en `back/` con `DATABASE_URL` configurada y el cliente generado mediante `npm run db:generate`.

En una base vacía se aplican todas las migraciones de [Prisma](../back/packages/database/prisma/migrations) en orden. Si la instalación anterior se creó con `db push`, el script reconoce los esquemas D04 y `fa24c7c` por sus tablas y la columna de rol. Registra las migraciones correspondientes y despliega las pendientes. La migración conserva las asignaciones y copia los roles de empresa a `UserTenantRole`. Las claves compuestas rechazan referencias cruzadas. Si hay datos incompatibles, revisa las filas indicadas y el estado de la migración antes de reintentar. Evita `db push` y los reinicios de volumen. Para revertir la actualización completa restaura el respaldo previo junto con el código anterior. Para corregir un plan publica otra versión.

La migración `0005_qa_integrity` conserva los importes históricos. Si dos decisiones usaron el mismo folio, guarda el folio anterior en `PlanningDecision.legacyFolio` y asigna una referencia distinta a la segunda. Revisa las decisiones marcadas antes de conciliar los costos. También pausa copias duplicadas de reglas iniciales y cancela gestiones activas duplicadas. La migración `0007_mission_delivery` guarda el identificador del envío pendiente y deja las nuevas reglas en pausa hasta su activación.

Revisa también el [ensayo de actualización desde 0008](../qa/README.md#actualización-desde-la-revisión-0008). Incluye la validación de las migraciones del repositorio, incluidas `0013_histories` y `0014_supply_lifecycle`, la restauración en una base aislada y las precauciones para revertir cambios.

## Ensayo privado de abastecimiento

El [procedimiento para el equipo local](piloto-local.md) usa una base privada y un acceso temporal limitado a los tres puntos de entrada de voz. El proveedor puede ser el titular de WhatsApp cuando solo se lo contacta por teléfono.

En el piloto, establece el mismo `SUPPLY_PILOT_EXPIRES_AT` en UTC terminado en `Z` en la API y el worker junto con la obra, el emisor y los cuatro teléfonos. La autorización vence aunque nadie cierre la sesión. El worker admite texto libre en el chat individual de la persona consultada durante los 15 minutos posteriores al envío. La aplicación identifica una sola pregunta vigente para esa persona y obra. La referencia queda en el servidor. Descarta el resto antes de descargar adjuntos. La API exige una reserva asociada al caso para cada comunicación externa.

Usa la migración `0016_continuous_supply` y la misma versión de API e interfaz. Mantén una instancia de ensayo con base de datos, Redis, worker y cuenta de WhatsApp propios. El modo `SUPPLY_PILOT=true` reserva ese proceso para el ensayo. El temporizador omite las demás automatizaciones y el distribuidor de avisos generales permanece inactivo, incluidos los envíos automáticos de seguridad. Las alertas de seguridad se conservan en la aplicación. **Nunca actives el piloto en la instancia operativa de una obra.**

1. Prepara la copia con ambos canales en `sim`, sin reglas activas. Crea la obra, asigna los roles, registra existencias y la OC, y publica la demanda de prueba con avisos. Comprueba la asignación en la vista previa. Elige una sola restricción con su identificador de planificación.
2. Después de comprobar el emisor y la franja del equipo, configura la API privada con `NODE_ENV=production`, `AUTO_SEED_DEMO=false`, `SUPPLY_PILOT=true`, `SUPPLY_PROJECT_ID`, `SUPPLY_CONSTRAINT_ID` y `SUPPLY_WHATSAPP_SENDER`. Define en E.164 `SUPPLY_FIELD_WORKER_PHONE`, `SUPPLY_WAREHOUSE_KEEPER_PHONE`, `SUPPLY_SUPPLIER_PHONE` y `SUPPLY_SITE_CHIEF_PHONE`. Deben ser cuatro números distintos y corresponder a los roles de la obra. Usa `WA_DEFAULT_TENANT_SLUG` y el código de la obra en el worker.
3. Configura los canales de voz y WhatsApp de esta guía, con ambos transportes en `real` y correo en `sim`. `VOICE_ALLOWED_DESTINATION` debe coincidir con el proveedor. Reserva una `VOICE_TRIAL_KEY` privada de al menos 32 caracteres. Comprueba HTTPS, WSS y firmas antes de iniciar la prueba. Una reserva ya utilizada se conserva incluso al reiniciar.
4. En **Automatizaciones → Coordinar abastecimiento** usa la regla semanal con aviso a jefatura y únicamente llamada y escalamiento interno. Simula y comprueba los cuatro roles, emisor, horario y saldo. Activa únicamente dentro de la franja acordada. Activar puede iniciar WhatsApp. La persona responde en el mismo chat sin copiar códigos. Solo se asocian respuestas a preguntas inequívocas. No se admiten respuestas de grupo ni reenvíos desde otro número.
5. Una vez confirmada la necesidad por terreno y bodega, la misión pasa a `TRIAL_READY`. En **Seguimiento de obra** la misma persona administradora que activó la regla puede validar la llave y confirmar una sola llamada de hasta 180 segundos. El endpoint `POST /api/v1/automations/missions/:id/trial-call` acepta `{}` y el encabezado `X-Voice-Trial-Key`. Resuelve el teléfono desde la misión. Si se pierde el acuse, consulta el historial antes de actuar. Un resultado incierto requiere revisión.
6. Comprueba los acuses de los canales, la evidencia del interlocutor, los tiempos y el saldo en la cronología. Al terminar pausa la regla, cancela pendientes y retira la autorización privada. El seguimiento normal de una obra se configura en una instalación distinta, sin el modo piloto ni llaves de ensayo.
