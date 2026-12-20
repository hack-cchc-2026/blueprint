# Destraba — Equipo Blueprint (Hack 2026 CChC)

Destraba usa PostgreSQL 16, Redis 7, una API NestJS, un worker de WhatsApp y un frontend React. El repositorio también incluye un [ERP independiente para pruebas de integración](erp/README.md).

---

## Estructura del repositorio

```text
.
├── docker-compose.yml          # Orquesta postgres, redis, api, worker-wa y web
├── .env.example                # Plantilla de variables de entorno
├── erp/                        # Aplicación autónoma Cordillera ERP
├── back/                       # Backend (NestJS + Prisma + Worker WhatsApp + Shared)
│   ├── package.json            # Workspaces del backend
│   ├── tsconfig.base.json
│   ├── api/                    # API REST NestJS + Auth JWT + Multi-Tenant + RBAC + Vercel AI SDK
│   │   ├── Dockerfile
│   │   └── docker-entrypoint.sh
│   ├── worker-wa/              # Proceso aislado whatsapp-web.js + BullMQ + QR en Redis
│   │   └── Dockerfile
│   └── packages/
│       ├── database/           # Schema Prisma, cliente y semilla idempotente (seed.ts)
│       └── shared/             # Tipos compartidos, roles, esquemas Zod y constantes de colas
└── front/                      # Frontend independiente (Vite + React + TypeScript + Tailwind)
    ├── Dockerfile
    ├── nginx.conf              # Proxy /api -> api:3000
    └── src/
```

---

## Qué está implementado hoy en código

### Backend (`back/`)
* **Multi-Tenant y aislamiento por empresa:** todas las tablas de negocio llevan `tenantId` y las consultas filtran estrictamente por el `tenantId` del JWT autenticado.
* **Autenticación y sesiones (`back/api/src/auth/`):**
  * `POST /api/v1/auth/login` — inicio de sesión con `bcryptjs` + JWT Access Token + Refresh Token rotado en PostgreSQL.
  * `POST /api/v1/auth/register-tenant` — registro de nueva constructora con usuario administrador y obra inicial.
  * `POST /api/v1/auth/refresh`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`.
* **Usuarios y Roles (`back/api/src/users/`):**
  * Roles de constructora (`TENANT_ADMIN`, `OPERATIONS_MANAGER`, `MEMBER`) y roles por obra (`SITE_ADMIN`, `SITE_CHIEF`, `FIELD_CHIEF`, `MACHINERY_CHIEF`, `BIM_COORDINATOR`, `HSE_OFFICER`, `WAREHOUSE_KEEPER`, `PROCUREMENT`, `OPERATOR`, `AUDITOR_ITO`).
  * `GET /api/v1/users`, `POST /api/v1/users`, `PATCH /api/v1/users/:id/roles` protegidos por `JwtAuthGuard` y `RolesGuard`.
* **Obras, Edificios y Horario Laboral (`back/api/src/projects/`):**
  * `GET /api/v1/projects`, `POST /api/v1/projects` (con 7 cuentas presupuestarias y horario laboral por defecto `Lun–Vie 08:00–18:00`, `America/Santiago`).
  * `POST /api/v1/projects/:id/buildings` (`1 Obra → N Edificios` compartiendo presupuesto, bodega y órdenes de compra).
  * `PATCH /api/v1/projects/:id` cambia el nombre y el gasto fijo diario en CLP. Las versiones publicadas de planificación mantienen su gasto histórico.
  * `PATCH /api/v1/projects/:id/buildings/:buildingId` cambia código, nombre o pisos (1 a 120). `DELETE` en la misma ruta elimina el edificio y conserva presupuesto, bodega y órdenes de la obra.
  * `PATCH /api/v1/projects/:id/working-hours` permite seleccionar de uno a siete días distintos y el inicio y fin de la jornada. Conserva los campos omitidos, incluidos los feriados y la zona horaria.
  * El editor envía `expectedUpdatedAt` con el último `updatedAt` de la obra o del edificio en los cambios de datos y horario. Al eliminar un edificio se envía en la URL. Si otra persona guardó cambios, la API devuelve 409 para que revises la versión actual.
  * `POST /api/v1/projects/:id/material-receipts` registra una entrada positiva de hasta tres decimales. Permite crear un material con código, nombre y unidad o elegir uno existente de la obra. Suma la cantidad al stock físico y disponible y conserva las reservas. Si se pierde la respuesta, repite la misma solicitud con el mismo `idempotencyKey` (UUID) para recuperar el comprobante sin sumar dos veces.
  * `GET /api/v1/projects/:id/purchase-orders/:orderId/dispatch-preview` devuelve el contacto, número, texto, modo y versión de la vista previa de WhatsApp o el motivo por el que no está disponible.
  * `PATCH /api/v1/projects/:id/purchase-orders/:orderId/dispatch-request` registra la solicitud por el saldo confirmado (`expectedRemainingQty`). Con `whatsapp` se validan `contactId`, `phone`, `message`, `transportMode` y `previewVersion` contra la vista previa. Sin ese objeto se conserva el registro interno. Ninguna opción modifica el stock ni el saldo de la orden.
* **Conexión IA con Vercel AI SDK + OpenAI (`back/api/src/ai/`):**
  * Usa `ai` + `@ai-sdk/openai` (`OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL` opcional).
  * `GET /api/v1/ai/status` — estado de configuración de OpenAI.
  * `POST /api/v1/ai/ask` — consulta en lenguaje natural sobre obras, edificios, bodega, órdenes de compra y mensajes recientes del tenant autenticado (`generateText`).
  * `POST /api/v1/ai/classify` — clasificación estructurada de avisos de obra en 4M + detección de riesgo crítico HSE (`generateObject` + Zod).
* **Conexión con WhatsApp (`back/worker-wa/` + `back/api/src/whatsapp/`):**
  * `worker-wa` corre `whatsapp-web.js` en proceso separado (sin acceso a Prisma) con sesión persistida en volumen Docker, publica estado y código QR en Redis, procesa envíos de la cola BullMQ `wa-out` y reenvía mensajes entrantes a `wa-in`.
  * `GET /api/v1/whatsapp/status`, `POST /api/v1/whatsapp/send`, `GET /api/v1/whatsapp/send/:jobId`, `GET /api/v1/whatsapp/messages`, `GET /api/v1/whatsapp/messages/:eventId/media`.
* **Base de datos y semilla (`back/packages/database/`):**
  * PostgreSQL 16 + [Prisma](back/packages/database/prisma/schema.prisma) con roles de constructora y obra, cuentas, versiones del plan, partidas y tasas de UF.
  * Semilla local idempotente (`NODE_ENV=demo` y `AUTO_SEED_DEMO=true`) con 2 constructoras aisladas para pruebas.
* **Planificación y costos (D02)** en [`@destraba/shared`](back/packages/shared/src/index.ts). La API valida el plan al publicarlo. La consola calcula escenarios sobre las versiones publicadas.

### Frontend (`front/`)
* **Login y creación de constructora:** acceso con correo/contraseña, registro de nueva constructora y accesos rápidos a cuentas de prueba.
* **Obras y Edificios:** visualización de obras del tenant, edificios compartidos, bodega, órdenes de compra, alta y edición de obras y edificios, eliminación de edificios con confirmación, edición de días y horas, ingreso de materiales y solicitudes de despacho por WhatsApp o con registro interno. Al desplegar un edificio se ven sus datos y la jornada de su obra. Solo administración de constructora y gerencia de operaciones pueden realizar estos cambios.
* **Equipo y permisos:** listado de usuarios de la constructora, alta de usuarios y cambio de roles según permisos.
* **WhatsApp de obra:** estado en vivo, render del código QR escaneable, envío de mensajes de prueba y bandeja de mensajes recibidos.
* **Consultas rápidas:** consulta a las obras del tenant y probador de clasificación de avisos de terreno conectados al backend IA.
* **Planificación (D04)** con portafolio, carta Gantt, versiones publicadas y simulación de decisiones.

---

## Probar el ERP de construcción

[Cordillera ERP](erp/README.md) se ejecuta como aplicación independiente con su propia interfaz, proceso y almacenamiento. Destraba consulta al proveedor por HTTP desde el backend. Puedes iniciar cualquiera de las dos aplicaciones por separado.

Para probarlas juntas desde la raíz, ejecuta los dos comandos. El segundo inicia una instancia aislada de Destraba con base temporal y comunicaciones simuladas.

```sh
docker compose --env-file /dev/null -f erp/compose.yaml up --build -d --wait

QA_UI_PORT=55285 docker compose --env-file /dev/null -p blueprint-erp-qa \
  -f qa/compose.yaml -f qa/browser.yaml -f docker-compose.erp.yml \
  up --build -d --wait web worker model
```

1. En [Cordillera ERP](http://127.0.0.1:3910/), crea `WC-402` en el piso 4 del Edificio Sur. El Edificio Norte ya tiene `WC-401`.
2. En [Destraba](http://127.0.0.1:55285/erp), entra con la cuenta de demo de administración de Andes (`admin@andes.cl`) o gerencia (`gerencia@andes.cl`). Abre **Abastecimiento ERP** y comprueba la bodega, la OC-412 y las unidades por edificio.
3. Adjunta el [CSV de Cordillera](datasets/planificacion-semanal-cordillera.csv) o su [versión Excel](datasets/planificacion-semanal-cordillera.xlsx). Pulsa **Comparar con plan**. Con 5 WC recibidos de 20 faltan 15. Guarda una recepción de 12 en el ERP y vuelve a comparar para ver que faltan 8.
4. Activa la caída en el ERP y vuelve a consultar. Destraba informa el error sin mostrar resultados parciales. Desactívala y repite la consulta.

La comparación de **Abastecimiento ERP** es de solo lectura. Para generar trabas, usa [Trabas y Decisiones](http://127.0.0.1:55285/trabas), elige la obra y pulsa **Subir plan** con el CSV o Excel adjunto. Cada carga consulta directamente el stock y las órdenes del ERP configurado para la obra. El archivo permanece en Destraba. Las obras sin conexión configurada siguen usando el inventario local.

- Con 12 WC disponibles para 20 requeridos, la carga registra una traba de 8 unidades en `SEM-01` con la OC-412. El saldo pendiente de recepción no cuenta como stock. Los avisos siguen las reglas existentes de la obra.
- La asignación consume el stock por fecha de inicio. Usa el SKU o el nombre exacto del artículo. Si el archivo incluye ambas columnas, se usa el SKU. Las partidas sin coincidencia quedan señaladas para revisión, sin generar faltantes ficticios.
- Si vuelves a subir el plan, se actualiza la traba del mismo material y partida. Con disponibilidad suficiente, se cierra la traba abierta del ERP que mantiene la misma referencia de planificación y no tiene decisiones. Esta conciliación ocurre al cargar el plan.
- Si falla la consulta al ERP, Destraba rechaza la carga antes de guardar una versión, crear trabas o iniciar avisos. Restablece la conexión y reintenta.

El [complemento de conexión local](docker-compose.erp.yml) conecta solo la API de Destraba a la red del ERP. Puedes omitirlo para ejecutar Destraba sin ERP. Para otro proveedor compatible configura las variables de [la plantilla](.env.example) en el backend. El [adaptador](back/api/src/integrations/erp/defontana.ts) implementa un subconjunto de la [API de Defontana Chile](https://defontana.atlassian.net/wiki/spaces/CDAV2/pages/1168244737/API%2BREST%2BINTEGRACI%2BN%2B-%2BDOCUMENTACI%2BN%2BCHILE). La lectura de unidades es opcional y propia del simulador. La compatibilidad con una cuenta real queda sin validar.

Para detener la demo y descartar la base temporal de Destraba, ejecuta lo siguiente. El volumen del ERP conserva las recepciones y los WC.

```sh
docker compose --env-file /dev/null -p blueprint-erp-qa -f qa/compose.yaml -f qa/browser.yaml -f docker-compose.erp.yml down
docker compose --env-file /dev/null -f erp/compose.yaml down
```

## Crear una automatización con tus palabras

En **Automatizaciones → Describir regla**, selecciona la obra y escribe qué debe pasar y qué acción quieres. Por ejemplo, «Cuando una OC lleve 3 días de atraso, avisa por WhatsApp a Adquisiciones». Los ejemplos se interpretan en el navegador. Para otras instrucciones, la API usa el modelo configurado con `OPENAI_API_KEY`. Evita incluir credenciales.

Pulsa **Generar vista previa**. Puedes editar cada paso, cambiar la obra y el horario en **Ajustes** o volver a **Editar instrucción** para generar otro borrador. **Simular** permite revisar las coincidencias sin enviar mensajes ni registrar una ejecución. **Descartar** vuelve a la galería sin crear la regla. **Guardar** la deja pausada hasta que decidas activarla.

## Solicitar despacho por WhatsApp

1. En **Contactos**, vincula un proveedor activo con teléfono internacional. El nombre del proveedor en el ERP (o la empresa si no hay nombre ERP) debe coincidir con el de la orden. Se da prioridad a los contactos de la obra. Ante coincidencias ambiguas, corrige el directorio antes de enviar.
2. En **Obras y Edificios → Solicitar despacho**, revisa el saldo. Elige **Solo registro interno** para dejar constancia y contactar al proveedor por separado. Para enviar un mensaje, elige **Enviar por WhatsApp al proveedor** y revisa el contacto, el número y el texto. **Confirmar y enviar WhatsApp** inicia el envío inmediato, incluso fuera del horario laboral.
3. **WhatsApp enviado** indica que el canal aceptó el mensaje. La fecha y la cantidad siguen pendientes de confirmación del proveedor. Consulta las respuestas en **WhatsApp**. Si falla el envío, revisa el contacto y la conexión antes de reintentar. Si el resultado es incierto, verifica el chat para evitar duplicados.
4. **Simular WhatsApp** conserva la orden pendiente y no contacta al proveedor. La plantilla de **Automatizaciones** para órdenes sin despacho o atrasadas gestiona el seguimiento por separado. El envío directo no ejecuta la plantilla ni inicia llamadas.

La migración `0006_dispatch_whatsapp` guarda el estado y el identificador del envío en la orden. Si ya se aplicó `0007_mission_delivery`, ejecuta igualmente `npm run db:migrate` en `back/`. Al reiniciar, la API consulta el resultado de los envíos pendientes sin volver a enviarlos. Para comprobar el flujo con un proveedor ficticio, consulta las [pruebas de regresión](qa/README.md).

## Planificación con datos de obra (D03)

1. Inicia la aplicación con `NODE_ENV=production` y `AUTO_SEED_DEMO=false`. Si tu archivo `.env` anterior activaba la semilla, desactívala antes de arrancar. Configura contraseñas propias y un `JWT_ACCESS_SECRET` privado. Usa una base separada para la demostración.
2. En **Crear constructora**, el primer usuario recibe la administración de la empresa y de la obra inicial. Para otras obras, un administrador de constructora puede abrir **Equipo y permisos → Editar obras**, asignar **Administrador de Obra** y guardar los cargos. Puede quitar un cargo en el mismo formulario.
3. Abre **Planificación**, selecciona la obra y elige **Crear línea base**. Ingresa fecha inicial, corte, costo diario, partidas WBS, duraciones en días corridos y predecesoras. La UF es opcional y requiere fuente. Al cambiar el corte se solicita de nuevo la tasa. Sin tasa, se calcula solo en CLP.
4. Publica la primera versión. Con **Nueva versión** puedes ajustar plazos o costos. La carta Gantt conserva la base y muestra el plazo vigente. **Actualizar** vuelve a consultar el servidor. El sobrecosto proyectado de una obra real usa los días adicionales y el costo fijo diario vigente. Las decisiones aprobadas se incluyen en la exposición total. Los saldos leen las cuentas guardadas y distinguen valores desconocidos de ceros.

La gerencia y la administración de constructora pueden consultar toda la cartera activa. Los demás usuarios ven sus obras asignadas. Solo `SITE_ADMIN` publica y resuelve decisiones en su obra. La API comprueba las asignaciones en cada solicitud, aunque el token sea anterior al cambio. La vista abierta se actualiza al navegar, recargar o pulsar **Actualizar**. El auditor solo consulta.

* `GET /api/v1/planning/projects/:id` devuelve la primera y la última publicación, las cuentas y el permiso de publicación.
* `POST /api/v1/planning/projects/:id/plans` recibe [Publication](back/packages/shared/src/planning/publication.ts) y `expectedVersion` (0 al crear la base). Los pesos son cadenas de enteros y la tasa usa punto decimal. Los datos inválidos reciben una respuesta 422. La publicación incluye calendario, horario de referencia, costo diario, corte, tasa y partidas. Se registra la autoría en la misma transacción. Si otro usuario ya publicó, la API responde 409. Guarda tus cambios pendientes aparte y vuelve a cargar la obra antes de intentarlo de nuevo.
* El motor usa días corridos. El horario de la obra queda registrado para trazabilidad. No se descuentan festivos. Los compromisos y gastos se consultan desde las cuentas disponibles. Este formulario edita el plan y su costo diario.

Las restricciones quedan asociadas a la versión publicada al recibir el reporte. Una revisión que ya incorpora una demora conserva la fecha mínima original. Los reportes anteriores a la primera publicación usan la línea base. Si el código WBS no coincide con una partida, la traba queda visible y fuera del pronóstico. Para los datos antiguos se toma la última publicación existente en la fecha de creación del reporte. Si falta la fecha inicial de un plan importado o sus partidas son inválidas, la cartera sigue mostrando las demás obras e indica cuál requiere revisión.

Las aprobaciones y descartes semanales requieren el rol de administrador de la obra. Las llamadas con obra se filtran por los permisos actuales. Solo la administración de la constructora puede consultar llamadas de la empresa que se guardaron sin identificador de obra.

### Migraciones y recuperación

Antes de actualizar una instalación existente, detén las escrituras y guarda un respaldo de PostgreSQL. El contenedor de la API ejecuta `npm run db:migrate` al iniciar. También puedes ejecutarlo en `back/` con `DATABASE_URL` configurada y el cliente generado mediante `npm run db:generate`.

En una base vacía se aplican todas las migraciones de [Prisma](back/packages/database/prisma/migrations) en orden. Si la instalación anterior se creó con `db push`, el script reconoce los esquemas D04 y `fa24c7c` por sus tablas y la columna de rol. Registra las migraciones correspondientes y despliega las pendientes. La migración conserva las asignaciones y copia los roles de empresa a `UserTenantRole`. Las claves compuestas rechazan referencias cruzadas. Si hay datos incompatibles, revisa las filas indicadas y el estado de la migración antes de reintentar. Evita `db push` y los reinicios de volumen. Para revertir la actualización completa restaura el respaldo previo junto con el código anterior. Para corregir un plan publica otra versión.

La migración `0005_qa_integrity` conserva los importes históricos. Si dos decisiones usaron el mismo folio, guarda el folio anterior en `PlanningDecision.legacyFolio` y asigna una referencia distinta a la segunda. Revisa las decisiones marcadas antes de conciliar los costos. También pausa copias duplicadas de reglas iniciales y cancela gestiones activas duplicadas. La migración `0007_mission_delivery` guarda el identificador del envío pendiente y deja las nuevas reglas en pausa hasta su activación.

### Configurar y comprobar la voz

Las llamadas por Twilio usan **GPT Live 1.2** (`gpt-live-1.2`) con `/v1/live/sessions` y audio PCMU a 8 kHz. El puente fija el modelo de audio e ignora las variables anteriores `OPENAI_REALTIME_MODEL` y `OPENAI_LIVE_MODEL`. La variable `OPENAI_REALTIME_VOICE=coral` solo elige el timbre. El resumen y el cierre con `end_call` se delegan a `OPENAI_LIVE_BACKEND_MODEL=gpt-6-luna` mediante Responses. La clave debe tener acceso a ambos modelos. Revisa el costo de ambos con tu proveedor. El modo `sim` conserva el simulador de texto.

1. En el **servicio API** configura `VOICE_TRANSPORT=real`, `TWILIO_ACCOUNT_SID` (AC…), `TWILIO_API_KEY_SID` (SK…), `TWILIO_API_KEY_SECRET`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` en E.164 y `OPENAI_API_KEY`. La clave de API y el número emisor deben pertenecer a la misma cuenta de Twilio. El token de esa cuenta valida la firma de los webhooks. `TWILIO_TWIML_APP_SID` es opcional.
2. Usa como `PUBLIC_BASE_URL` el origen HTTPS público, sin ruta ni parámetros. El proxy debe conservar la firma de Twilio, la consulta y la ruta al reenviar los POST a `/api/v1/voice/incoming` y `/api/v1/voice/callback`, y permitir WSS en `/api/v1/voice/media-stream`. Para recibir llamadas externas indica la constructora en `VOICE_DEFAULT_TENANT_SLUG`. Los cambios de modo en la interfaz son por constructora y se restablecen al reiniciar la API.
3. **Solo para un ensayo autorizado** en una instalación con cuentas demo, configura en la API `VOICE_ALLOWED_DESTINATION` con el destino E.164 y `VOICE_TRIAL_KEY` con una llave aleatoria privada de al menos 32 caracteres. En una instalación privada deja ambos campos vacíos para el uso habitual. Si defines cualquiera de ellos, se activa la restricción del ensayo. La administración puede verificar la llave en **Llamadas** o `/dev-test`. La pantalla la conserva en memoria hasta salir del panel. La API la recibe en el encabezado `X-Voice-Trial-Key`, nunca como parámetro de URL.
4. Comprueba el modo y los campos de configuración en `GET /api/v1/voice/status`. Solo `canCall=true` permite iniciar un intento desde esa pantalla. En el ensayo, conversa sobre una obra ficticia. El asistente pregunta por el avance, profundiza en los bloqueos según las respuestas y contrasta el próximo paso. Puedes corregir el resumen, hacer preguntas y despedirte cuando quieras. Cada llave habilita **un solo intento**, de hasta tres minutos, incluso si se pierde la respuesta o Twilio rechaza la llamada. La reserva queda en PostgreSQL y la aplicación rechaza un segundo intento con la misma llave. Retira los dos valores al concluir el ensayo.
5. Ante un corte de red consulta el historial antes de repetir la llamada. `call.created` acredita la aceptación, `stream.start` y `ws.open` el establecimiento de las conexiones. `audio.received` y `audio.sent` registran el primer paquete en cada sentido. Comprueba además las dos voces en la transcripción, el acuse del interlocutor y el estado de cierre. Para las trazas, monta un volumen privado y persistente para `VOICE_LOG_PATH`. El historial guarda hasta 50 intentos por instancia y la vista devuelve los últimos 20 del modo y alcance permitidos. Los callbacks y el audio necesitan llegar a la misma instancia.

Para ensayar una consulta informativa a un proveedor, escribe en el objetivo «Preguntar por disponibilidad y plazos de cerámicos, sin asumir cantidades». Ajusta el material a la obra. El asistente se identifica, explica que es una prueba sin pedido real y hace una pregunta por turno. Conserva la incertidumbre del proveedor y deja las cantidades abiertas. Una estimación de entrega no confirma un despacho.

[Pruebas de aislamiento y actualización](qa/README.md#d03) · [Captura de una publicación de prueba](qa/evidence/d03-publication.png)

## Recorrido de planificación

1. En la instalación de prueba, entra con `admin@andes.cl` y abre [Planificación](http://localhost:5173/portafolio). Selecciona Conjunto Cordillera y revisa la línea base, sus partidas, holguras y cuentas.
2. Publica una nueva versión y recarga la página para comprobar el cambio. Las cargas semanales también se numeran, pero solo las publicaciones establecen el vigente. **Trabas y Decisiones** muestra las restricciones que se pueden simular. Usa proveedores de prueba y evita el despacho automático en pruebas manuales.
3. Comprueba con `gerencia@andes.cl` que aparecen las dos obras de Andes. El jefe y el auditor solo tienen Cordillera. La administración de Litoral solo tiene Puerto. La semilla predeterminada crea tres obras. Para incluir la cuarta obra del conjunto de datos chileno configura `SEED_CHILE_MVP=true` en la instalación de demo. Desactivar esa opción conserva las obras ya creadas.

La compilación de `front/` necesita la carpeta `back/packages/shared/src` del mismo repositorio. Docker Compose la incluye mediante `additional_contexts`. Para una compilación web independiente usa `docker buildx build --build-context shared=./back/packages/shared/src ./front` desde la raíz.

## Probar el motor de planificación y costos

Con las dependencias de `back/` instaladas, ejecuta este ejemplo desde la raíz. Usa los [datos ficticios de Norte](back/packages/shared/src/fixtures/norte.ts) sin conectarse a PostgreSQL, Redis, WhatsApp ni IA.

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

- [`schedule(plan)`](back/packages/shared/src/planning/contracts.ts) usa días corridos, fechas locales `AAAA-MM-DD`, intervalos `[inicio, fin)` y relaciones fin a inicio sin desfase. La duración cero representa un hito. Para una tarea comenzada, los días restantes se cuentan desde el inicio de `statusDate`. Para una terminada se conserva su fin real exclusivo. Las fechas tardías y holguras son analíticas y no modifican los hechos.
- [`simulate(input)`](back/packages/shared/src/finance/contracts.ts) compara una línea base y un plan vigente de la misma obra. El llamador debe autorizar y seleccionar los datos de esa obra. Cada restricción confirmada aporta una fecha mínima absoluta. Para simular una recuperación se necesita la versión citada en la base o el vigente. Las restricciones verificadas dejan de afectar el cálculo. Una compuerta sin fecha o partida devuelve `BLOCKED` y montos nulos. Las demás restricciones incompletas aparecen en `unmodeledConstraintIds`.
- Los costos son cadenas de pesos enteros. `approvedCosts` incluye una entrada por decisión y `actualCostClp` sustituye el costo estimado cuando se conoce el total real. La intervención propuesta debe ser nueva. El beneficio es proyectado y puede ser negativo. `budgetBalanceClp` exige el compromiso abierto y devuelve `null` si falta un monto.
- El llamador entrega la tasa en pesos por UF con fecha y fuente. Si falta o corresponde a otra fecha, `ufStatus` devuelve `PENDING` y se conserva el cálculo en CLP. `clpToUf` redondea a dos decimales y `ufToClp` al peso, con mitades alejadas de cero.
- Las entradas mal formadas producen `ZodError`. Un ciclo, una referencia inexistente, versiones contradictorias o una recuperación imposible producen `RangeError`.

---

## Cómo levantar el proyecto con Docker

1. Crea tu archivo `.env` a partir de la plantilla. Solo las consultas de IA requieren `OPENAI_API_KEY`.
   ```bash
   cp .env.example .env
   ```
2. Levanta todos los servicios (PostgreSQL, Redis, API, Worker WhatsApp y Web):
   ```bash
   docker compose up --build
   ```
3. Accesos locales:
   * **Frontend:** http://localhost:5173
   * **API Healthcheck:** http://localhost:4000/api/v1/health
   * **PostgreSQL:** `localhost:5432` (ajustable con `POSTGRES_PORT`) · **Redis:** `localhost:6379`

---

## Vincular WhatsApp

Cada despliegue vincula **una cuenta de WhatsApp de trabajo a una constructora**. El worker recibe mensajes directos y de grupo con texto, imágenes, audios/notas de voz y documentos PDF (hasta 10 MB) de esa cuenta. Cuando `OPENAI_API_KEY` está configurada, la API guarda el archivo en el volumen `wa_media` y genera automáticamente una descripción de imagen, transcripción de audio o resumen de PDF, dejándolo visible en la bandeja y disponible para el asistente IA. Usa un teléfono dedicado. Evita vincular una cuenta personal o una cuenta real con los accesos de demostración habilitados.

1. Configura `WA_DEFAULT_TENANT_SLUG` con el identificador de una constructora activa. La semilla usa `andes`. El identificador configurado queda reservado y no puede solicitarse desde el registro público. El teléfono del remitente solo identifica a una persona dentro de esa constructora.
2. Si el teléfono corresponde a una obra, configura `WA_PROJECT_CODE` con su código exacto, por ejemplo `CORD-01`. Los integrantes ven solo los mensajes de sus obras asignadas. Si el código queda vacío, se pueden vincular las respuestas directas de texto a una única pregunta vigente del mismo remitente. Los mensajes sin correspondencia inequívoca quedan en la bandeja de administración y operaciones. Si el código es incorrecto, el trabajo falla y se reintenta sin reasignarlo a otra obra.
3. Inicia sesión como administrador de la constructora, abre **WhatsApp de obra** y escanea el QR desde **Dispositivos vinculados** en el teléfono. Solo administración puede ver el QR. La sesión se conserva en el volumen `wwebjs_auth`.
4. Con la cuenta conectada, administración y operaciones eligen la obra del mensaje y un número con código de país. `PENDING` indica que el trabajo sigue en cola. `SENT` acredita aceptación y solo `delivered=true` indica un acuse del dispositivo disponible al enviar. Ante `UNKNOWN` revisa la conversación antes de repetir el envío. `FAILED` identifica un rechazo previo al envío. Si se pierde la conexión, el borrador queda en la pantalla para esa conversación, obra y modo.
5. Con `NODE_ENV=demo` la API restringe la vinculación de WhatsApp y los envíos reales de WhatsApp y correo. Usa `WA_TRANSPORT=sim` y `EMAIL_TRANSPORT=sim`. Para probar entregas reales, usa una instalación de acceso privado, cuentas autorizadas y un teléfono de trabajo dedicado.

En las gestiones por WhatsApp, cada persona puede responder con sus propias palabras. Si hay varias preguntas abiertas, se evita asignar una respuesta por inferencia. Las referencias de envíos anteriores siguen siendo válidas para identificar la consulta.

El estado de conexión vence a los 30 segundos si el worker deja de actualizarlo. Ante una desconexión, el worker intenta iniciar de nuevo el cliente. Para diagnosticar problemas usa `docker compose logs -f worker-wa api`.

**Al actualizar desde la versión inicial**, deja terminar los envíos antes de reconstruir la API y el worker juntos. Los perfiles, las colas y el estado de Redis ahora se separan por constructora y cliente. Hay que volver a vincular el teléfono una vez. Los trabajos de las colas antiguas no se reproducen automáticamente. Los mensajes ya guardados en PostgreSQL conservan su asignación original.

## Pruebas locales

Para las pruebas de integración con WhatsApp e IA simulados, consulta [la guía de QA](qa/README.md).

Con Node.js 22 actualizado y npm, ejecuta desde la raíz del repositorio

```bash
(cd back && PUPPETEER_SKIP_DOWNLOAD=true npm ci && npm test)
(cd front && npm ci && npm test && npm run build)
```

Estas pruebas usan un cliente simulado y se ejecutan sin teléfono, Redis ni PostgreSQL. Para iniciar el worker fuera de Docker con el navegador del sistema, define `PUPPETEER_EXECUTABLE_PATH` y exporta la misma configuración de Redis y WhatsApp en ambos procesos. `REDIS_URL` tiene prioridad sobre `REDIS_HOST` y `REDIS_PORT`.

---

## Cuentas de prueba locales

Desde `back/`, ejecuta `npm run demo` solo en una instalación de prueba aislada. El comando activa `NODE_ENV=demo` y `AUTO_SEED_DEMO=true` y levanta Docker Compose. Con esas variables y una base local migrada, `npm run db:seed` puede repetirse sin borrar datos ni restaurar cargos revocados. El servidor rechaza el arranque con semilla habilitada fuera de `demo` o `test`. Sin modo demo se ocultan los accesos de ejemplo y se deniegan sus sesiones.

Contraseña para todas: `Destraba2026!`

| Correo | Constructora | Rol |
| --- | --- | --- |
| `admin@andes.cl` | Constructora Andes SpA | Administrador de Constructora |
| `gerencia@andes.cl` | Constructora Andes SpA | Gerente de Operaciones |
| `auditor@andes.cl` | Constructora Andes SpA | Auditor / ITO de Norte |
| `compras@andes.cl` | Constructora Andes SpA | Adquisiciones de Norte |
| `jefe@andes.cl` | Constructora Andes SpA | Jefe de Obra (`Conjunto Cordillera`) |
| `bodega@andes.cl` | Constructora Andes SpA | Bodeguero (`Conjunto Cordillera`) |
| `prevencion@andes.cl` | Constructora Andes SpA | Prevencionista de Riesgos (`Conjunto Cordillera`) |
| `admin@litoral.cl` | Constructora Litoral Ltda. | Administrador de Constructora (`Obra Puerto`) |

---

## Variables de entorno principales (`.env.example`)

| Variable | Uso |
| --- | --- |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `DATABASE_URL` | Conexión a PostgreSQL 16 |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_URL` | Conexión a Redis 7 (BullMQ + estado/QR WhatsApp) |
| `API_PORT`, `WEB_PORT`, `CORS_ORIGIN` | Puertos expuestos (`4000` API, `5173` Web) |
| `JWT_ACCESS_SECRET` | Firma de tokens de acceso. Si falta, se genera una clave aleatoria al iniciar la API. |
| `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL` | Configuración de Vercel AI SDK + OpenAI |
| `WA_DEFAULT_TENANT_SLUG`, `WA_CLIENT_ID` | Constructora propietaria e identificador de la cuenta de WhatsApp |
| `WA_PROJECT_CODE` | Obra opcional para los mensajes entrantes de la cuenta |
| `NODE_ENV`, `AUTO_SEED_DEMO` | Por defecto `production` y `false`. Solo `demo` y `test` admiten `true`. |
