# Destraba · Plan de implementación de correcciones

## Cierre del 19 de diciembre de 2026

**Ocho tareas resueltas con el alcance acordado.** [Informe de cierre y pruebas de la candidata `cccbdc3`](qa/evidence/fixes/cccbdc3/README.md) · [Matriz de rutas](qa/evidence/fixes/8b47aef/baseline.md#reproducción-de-las-nueve-incidencias) · [Seis historias en producción con `8b47aef`](qa/evidence/fixes/8b47aef/README.md) · [Servicios y tiempos](qa/evidence/fixes/8b47aef/verificacion.md).

- **T0 y T1.** Se repitieron las nueve reproducciones en un entorno aislado. Chromium midió 255 ms desde Obras hasta verificar stock, faltante, orden y proveedor. Por indicación del usuario se simuló el recorrido humano.
- **F03 y F07.** El destinatario confirmó conversación en ambos sentidos en la única llamada. Se omitió la prueba externa de WhatsApp y correo por indicación del usuario. Se verificó la secuencia con proveedores simulados.
- **F09 y T2.** Se corrigieron los campos de recepción en Bodega y se probaron tres perfiles móviles en Chromium. Se verificaron las migraciones con una copia anonimizada de 0008. La jornada completa usó datos sintéticos en una preproducción local independiente.

**Decisión.** Demo guiada lista con canales simulados. El piloto con entregas externas e inventario operativo sigue pendiente. El ajuste móvil pertenece a la candidata de la rama. La última publicación de Railway verificada aquí corresponde a `8b47aef`.

## Plan original y seguimiento

> **Para quien implemente**. Usar `superpowers:executing-plans` para avanzar tarea por tarea. Marcar cada casilla al verificar su resultado y conservar la evidencia de la revisión.

**Objetivo.** Corregir las nueve incidencias del QA de producción del 19 de diciembre de 2026 y demostrar las seis historias de usuario antes de presentar la demo integral o iniciar un piloto.

**Arquitectura.** La API autoriza por constructora, obra y acción, calcula cantidades y conserva la trazabilidad. El cliente muestra la misma información en planificación, decisiones y terreno. Separar consulta del ERP, movimientos de bodega, clasificación de texto, publicación de alertas y entrega a proveedores.

**Tecnologías.** NestJS, TypeScript, Prisma, PostgreSQL, Redis/BullMQ, SSE, React, Vite y Playwright. Integraciones con ERP, Twilio, OpenAI Realtime, WhatsApp y correo.

**Base de trabajo.** Rama local `main` en `c8fa834`. Las evidencias originales se conservan en el equipo que realizó la corrida. El informe de seis páginas está en `output/pdf/Destraba-QA-produccion-2026-12-19.pdf`. El índice de 40 capturas, `http.csv` y `consultas-andes.json` están en `qa/evidence/2026-12-19-produccion/`. El [informe publicado](qa/evidence/fixes/8b47aef/README.md) contiene los resultados y capturas seleccionados.

## Orden de ejecución

El resultado inicial fue **NO LISTA**. Pasaron HU-02 y HU-06 dentro del alcance probado. Mantener esas dos historias como controles de regresión. Los identificadores siguientes corresponden, en orden, a las nueve filas de la página 5 del informe.

| ID | Prioridad | Historia | Resultado que permite cerrar | Responsable propuesto | Capturas |
|---|---|---|---|---|---|
| F01 | P0 | HU-04 | Alerta HSE publicada, recibida y acusada en vivo | Prevención y API | 17, 18, 23 a 28 |
| F02 | P1 | HU-05 | La IA distingue saldo de OC y faltante por frente | Datos e IA | 02, 12, 14, IA-01 a IA-03 |
| F03 | P1 | HU-03 | Voz real operativa y estado coherente en ambas pantallas | Infraestructura y voz | 30 |
| F04 | P1 | HU-01 | Bodega recibe y atiende solicitudes internas de su obra | Operaciones y permisos | 01, 07, 36 |
| F05 | P2 | HU-03 | Contactos rechaza teléfonos inválidos al crear y editar | Directorio | 19, 21 |
| F06 | P2 | HU-03 | Cada ejecución muestra su obra y un resultado inequívoco | Automatizaciones | 13, 22, 25 |
| F07 | P2 | HU-03 | WhatsApp distingue vinculación, conexión y entrega | Integraciones | 31 |
| F08 | P3 | HU-06 | Las preguntas sugeridas pertenecen a la cartera visible | Asistente | 06, 16, 20, 32, 37 |
| F09 | P3 | HU-02, HU-06 | Navegación y acciones de terreno legibles a 390 × 844 | Diseño y frontend | 07 a 09, 15, 29, 33 a 36 |

1. **Primero, T0** identifica la versión y prepara datos aislados. Iniciar el diagnóstico de F03 en paralelo con T0, sin cambiar el servicio equivocado.
2. **Para desbloquear el piloto**, ejecutar F01 y F04 en paralelo con F03. Definir el contrato de abastecimiento de T1 antes de conectar F02. F01 puede comenzar con publicación web aunque falte recuperar Lookahead.
3. **Para completar la gestión**, desarrollar F05, F06, F07 y F08 de forma independiente. Probar la entrega integrada después de F03, F05, F06 y F07. Finalizar F09 con los controles reales de F01, F04 y T1.
4. **Para salir**, ejecutar T2 sobre la misma compilación candidata. Cada tarea termina con revisión de su cambio y un commit independiente con el identificador correspondiente. Registrar los cambios de infraestructura por despliegue, sin incluir secretos en Git.

## Restricciones generales

- Usar el prefijo `/api/v1` para las rutas HTTP de backend. Las rutas de pantalla se indican sin ese prefijo. Los contratos marcados como propuestos aún deben implementarse.
- Mantener aislamiento por constructora y obra en consultas, mutaciones, eventos, historial y contexto de IA. Comprobar permisos en el servidor aunque la interfaz oculte la acción.
- Usar datos y canales simulados en la regresión automática. Reservar las pruebas reales para destinos autorizados. Evitar que las cuentas demo públicas puedan iniciar comunicaciones reales fuera del ensayo controlado.
- Trabajar con tiempos de Santiago en pantalla y UTC en trazas. Conservar fecha, versión de obra, rol, modo, código HTTP y evidencia anonimizada. Excluir credenciales, QR de vinculación, teléfonos completos y transcripciones privadas.
- Ejecutar primero la prueba que reproduce cada fallo. Confirmar que falla por la causa prevista, aplicar el cambio mínimo y repetir la misma prueba. Si la versión candidata ya lo corrige, aportar la prueba verde y evitar duplicar la solución.

## Cinco casos que requieren revisión especial

| Caso | Comportamiento esperado | Prueba responsable |
|---|---|---|
| Evento creado mientras se renueva la sesión o se reinicia la API | Recuperación sin pérdidas, duplicados ni cambio de obra | F01 |
| Dos partidas usan el mismo SKU y una OC ya descontó recepciones | Stock asignado una vez por plan y saldo independiente | T1 y F02 |
| El proveedor acepta una llamada y la interfaz pierde la respuesta | Consultar el intento existente antes de volver a marcar | F03 |
| Doble toque o dos bodegueros atienden la misma solicitud | Un movimiento físico, un comprobante y saldo consistente | F04 |
| Cambio de constructora con respuestas en tránsito | Descartar datos anteriores, incluidas sugerencias, mensajes y eventos | F08 y T2 |

---

## T0 · Identificar el despliegue y fijar la línea base

**Archivos y fuentes.** [README](README.md), [guía de QA](qa/README.md), [rutas del cliente](front/src/App.tsx), [API del cliente](front/src/lib/api.ts), [adaptador ERP](back/api/src/integrations/erp/erp.service.ts). Crear `qa/evidence/fixes/<revision>/baseline.md` para la nueva corrida.

- [x] Registrar en Railway proyecto, entorno, servicio, revisión y despliegue de web, API y worker. Verificar a qué API llegan el dominio principal y el respaldo. Comparar con `git rev-parse HEAD`. Identificar la revisión de las migraciones antes de preparar cambios.
- [x] Resolver la diferencia de versiones. Producción tenía `/dev-test/erp` y `/planning/lookahead/plans`. La copia local tiene `/erp`, un ERP separado y `RealPlanningView`. No se encontró `LookaheadPlanningPanel` en esta revisión. Recuperar el código del despliegue y ubicar el panel, sus rutas y su almacenamiento antes de intervenirlos. No desplegar esta rama a ciegas ni reemplazar los planes existentes.
- [x] Crear un ensayo aislado con Andes, Litoral y los cinco accesos de rol. Restaurar desde fixtures el escenario inicial de 5 WC sobre 20, 6 bloqueos y 0/14 restricciones liberadas. Separar el plan semanal de 20 WC de B-S2, que requiere 6. Documentar el origen de cada cifra.
- [x] Inventariar los residuos de la prueba anterior. WC-419 del simulador, plan semanal QA-1912 v2, dos simulaciones y restricción de baranda liberada que dejó 1/15. Excluirlos de las métricas comerciales mediante un entorno limpio. Conservar la auditoría. El contacto y la regla temporales se retiraron.
- [x] Repetir las nueve reproducciones sin envíos ni movimientos reales y registrar cuáles siguen presentes. Guardar en la línea base la matriz de rutas, la revisión candidata y los resultados.

## F01 · P0 · Publicar y cerrar una urgencia HSE

**Modificar** `back/api/src/governance/{events.controller,realtime-events.service,governance.module}.ts`, `back/api/src/whatsapp/whatsapp.service.ts`, `back/api/src/automations/automations.service.ts`, `front/src/App.tsx`, `front/src/components/AssistantPanel.tsx`, `front/src/planning/RealPlanningView.tsx` y `front/src/lib/api.ts`. Crear `back/api/src/governance/hse-alerts.service.ts` y una migración aditiva desde `back/packages/database/prisma/schema.prisma`.

- [x] Crear `qa/hse-browser.mjs` e incorporarlo a `qa/regression-browser.mjs`. Probar con contextos separados de Prevención y Administración. Reproducir la clasificación urgente sin publicación y la restricción de checklist que no aparece en Decisiones. Un SSE 200 por sí solo no demuestra entrega.
- [x] Mantener `POST /ai/classify` como borrador. Añadir «Reportar urgencia» desde terreno y desde una restricción de seguridad. Permitir el reporte manual si la IA falla. Pedir obra, frente, descripción y responsable. Mostrar folio y estado solo después de guardar.
- [x] Implementar `POST /events/hse` con `{projectId, front, description, assigneeId, requestId, constraintId?}`. Validar pertenencia de obra, destinatario y restricción. Permitir a `HSE_OFFICER` asignado y administración autorizada. Persistir alerta, folio y actor con clave única por constructora, obra y solicitud. Reintentar sin duplicar.
- [x] Sustituir el listado HSE en memoria como fuente de verdad por lectura persistente. Emitir `hse_alert` tras confirmar la transacción y distribuir entre réplicas con el Redis existente si corresponde. Integrar las alertas emitidas por WhatsApp y reglas evitando avisos duplicados.
- [x] Proponer `POST /events/hse/:id/ack` y `POST /events/hse/:id/resolve` con actor, hora y motivo de cierre. Separar descartar el banner, acusar recibo y resolver. Liberar una restricción de planificación no debe cerrar una urgencia. Refrescar Decisiones con cada transición y recuperar pendientes al reconectar.
- [x] Ejecutar `sh qa/regression.sh`. Exigir una alerta visible sin F5 en ambas sesiones en **≤ 2 s** en ensayo controlado, objetivo propuesto. Probar caída de red, 401 seguido de renovación, reinicio, doble publicación, acuse concurrente y rechazo de otra obra. Verificar cero alertas en Litoral y que Prevención no puede editar usuarios ni cambiar canales del tenant.

## F04 · P1 · Recepción y despacho interno por obra

**Modificar** `back/api/src/projects/{projects.controller,projects.service}.ts`, `back/api/src/common/guards/project.guard.ts`, `front/src/components/{ProjectsPanel,ProjectEditor}.tsx`, `front/src/lib/api.ts` y el esquema Prisma. Crear `back/api/src/projects/warehouse.service.ts` si no existe una operación equivalente en la versión recuperada.

- [x] Ampliar `qa/projects.mjs`, `qa/dispatch.mjs` y `qa/dispatch-browser.mjs` con el perfil `WAREHOUSE_KEEPER`. Comprobar la ausencia inicial de controles. El 403 observado corresponde a `dispatch-preview`. Las escrituras de producción quedaron bloqueadas por revisión automática y deben ensayarse en la base desechable.
- [x] Separar permisos de recibir, atender internamente y solicitar al proveedor. Autorizar `POST /projects/:id/material-receipts` en la obra asignada y limitar los artículos al catálogo permitido. Mantener edición de obra, altas administrativas y envío externo bajo los roles vigentes. Separar estos controles de `canManage`.
- [x] Incorporar una bandeja interna. Proponer `POST /projects/:id/internal-dispatches` con recurso, cantidad y frente, `GET` para los pendientes y `PATCH /projects/:id/internal-dispatches/:requestId` con cantidad atendida, clave de reintento y versión. Distinguir pendiente, parcial y atendida. El envío al proveedor de una OC es otra operación.
- [x] Aplicar transacción, validación de reservas, unidades y saldo disponible, idempotencia y bitácora. En obras con ERP de lectura, distinguir recepción local de recepción confirmada por ERP. Mostrar conciliación pendiente hasta verificar el origen. No sumar dos veces el mismo ingreso.
- [x] Ejecutar `sh qa/regression.sh`. En bodega local, recibir 3 sobre 5 y atender 2 debe dejar 6 tras F5. Probar reintento, concurrencia, rechazo por exceso y otra obra. Confirmar que la OC y la cola de WhatsApp no cambian por un despacho interno. Verificar los efectos del ERP en T1.

## T1 · HU-01 y HU-02 · Conciliar abastecimiento, semana y Lookahead

**Modificar** `back/api/src/planning/{weekly-import,weekly-planning.service,planning-api.service}.ts`, `back/api/src/integrations/erp/preview.ts`, `front/src/components/{ErpPanel,WeeklyPlanPanel}.tsx`, `front/src/planning/RealPlanningView.tsx` y el panel identificado en T0. Mantener `weeklyBalances` y `evaluateErpPlan` como puntos de cálculo.

- [x] Extender `back/test/weekly-import.test.cjs`, `qa/erp.mjs`, `qa/erp-browser.mjs` y `qa/weekly-browser.mjs`. Fijar los casos siguientes antes de modificar las vistas.

| Caso independiente | Resultado obligatorio |
|---|---|
| SEM-01, piso 4, CSV y XLSX del directorio `datasets/` | 20 requeridos, 5 disponibles, 15 faltantes. OC-412, Sanitarios del Pacífico S.A., saldo 15 y fecha sin confirmar |
| B-S2, piso 3 | 6 requeridos, 5 disponibles, 1 faltante. Saldo de OC 15 |
| Stock ERP 12 y luego 20 para SEM-01 | Faltante 8 y luego 0. Resolver solo la restricción cubierta de ese origen y versión aplicable |
| Dos líneas del mismo plan requieren 4 y 3 con stock 5 | Asignar por fecha y orden de archivo. Faltante total 2 |
| ERP caído o SKU sin correspondencia | 503 claro o ítem sin identificar. Conservar la última versión. Nunca presentar disponibilidad inventada |

- [x] Definir `SupplyFact` en `back/api/src/planning/supply-facts.ts` con obra, versión, semana, WBS, SKU, unidad, cantidades requerida, disponible y faltante, OC, saldo, proveedor, fecha prometida, fuente y hora de consulta. Reutilizarlo en F02. Distinguir desconocido de cero y recepción de despacho. No inferir atraso sin fecha.
- [x] Mostrar desde CORD-01 los datos de la tabla y distinguir simulación, inventario local y ERP conectado. Validar WC por edificio y piso en el sistema que registra la unidad. Con el ERP separado, cambiar los escenarios en su consola. Probar piso 4 válido, piso 8 de 7 inválido, caída y recuperación sin perder ubicaciones.
- [x] Mostrar «Lista», «Pendiente» y «Bloqueada» con filtros por obra, semana, estado y responsable. Enlazar partida, restricción, insumo y OC. Explicar por qué una restricción aún no impacta la ruta crítica. Mostrar el calendario usado por la Gantt y el efecto de un cambio de jornada antes de publicar.
- [x] Ejecutar `(cd back && npm test)` y `sh qa/regression.sh`. Verificar estado y autor tras F5 y segunda sesión, rechazo de CSV vacío y fecha 2026-02-30 en fila 2, importación válida semanal y de tres semanas, sin sustituir la Gantt publicada. Cronometrar en Chromium el recorrido desde Obras hasta verificar stock, faltante, OC y proveedor en **menos de 2 minutos**. La simulación sustituye la prueba humana por indicación del usuario.

## F02 · P1 · Respuestas ejecutivas verificables

**Modificar** `back/api/src/ai/ai.service.ts`, `front/src/components/AssistantPanel.tsx`, `front/src/lib/api.ts` y `qa/model.cjs`. Crear `back/test/ai-supply.test.cjs`.

- [x] Reproducir la respuesta errónea de 10 WC con los casos de T1. Probar también falta de fecha, ausencia de datos, proyectos sin planificación y una pregunta sin WBS.
- [x] Alimentar `ask` con hechos de abastecimiento de T1 y restricciones visibles por usuario. Calcular las cantidades en servidor. Validar las cifras de la respuesta contra esos datos o presentar una respuesta estructurada si el modelo contradice las fuentes. Sin un plan identificado, informar el saldo de OC y distinguir los frentes disponibles.
- [x] Agregar citas a la OC, stock y partida con fecha de corte. Separar cero días de atraso CPM de los seis bloqueos del Lookahead. Priorizar las tres trabas de la primera semana y proponer responsable y siguiente acción. Evitar consultas repetidas y limitar el contexto a hechos pertinentes.
- [x] Ejecutar `(cd back && npm test)` y `sh qa/regression.sh`. Repetir en la candidata las tres preguntas exactas de [las consultas de Andes](qa/evidence/fixes/8b47aef/verificacion.md#pruebas-en-producción) cinco veces cada una. Registrar tiempos hasta texto visible, aciertos y enlaces. Exigir menos de 10 s por respuesta, sin cifras inventadas ni mezcla de constructoras. Línea base de una corrida, 10,15 s, 2,53 s y 5,71 s.

## F03 · P1 · Twilio en Railway y voz en tiempo real

**Modificar** `back/api/src/voice/{voice.service,voice.controller,voice-realtime.bridge}.ts`, `front/src/components/{DevTestPage,VoicePanel,CallsInboxPanel}.tsx`, `front/src/lib/api.ts`, `.env.example` y `README.md`. Registrar la configuración efectiva en Railway sin copiar secretos al repositorio.

- [x] Ampliar `back/test/communications.test.cjs` y `qa/communications-browser.mjs` con modo real incompleto, real listo y simulación. Reproducir el 503 de `POST /voice/call` y las etiquetas contradictorias de historial. Asegurar que un estado incompleto no inicia llamada.
- [x] Comparar en el servicio **API** de producción las condiciones de `VoiceService.isConfigured` con las variables efectivas, incluidas referencias vacías. Revisar `TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET`, `TWILIO_PHONE_NUMBER`, `TWILIO_AUTH_TOKEN`, `PUBLIC_BASE_URL` HTTPS y `OPENAI_API_KEY`. Verificar modo real efectivo. La ausencia local de `TWILIO_AUTH_TOKEN` es una pista, no confirma el problema en Railway. `TWILIO_TWIML_APP_SID` no forma parte de ese chequeo en la versión local.
- [x] Corregir solo los valores ausentes o inconsistentes desde la cuenta autorizada. Verificar correspondencia entre cuenta, clave, número emisor y token para firmas. Usar como base el origen público de la API sin duplicar `/api/v1`. Comprobar `POST /voice/incoming?contextId=…` y conexión WSS a `/api/v1/voice/media-stream`. Conservar la validación de firmas.
- [x] Mostrar desde `GET /voice/status` modo, disponibilidad y motivo de bloqueo sin secretos. Dar al administrador los nombres de campos faltantes. Unificar consola e historial. Conservar intentos fallidos con identificador interno, hora, error saneado y estado final. No registrar un intento rechazado como llamada cursada.
- [x] Ejecutar `(cd back && npm test)` y `sh qa/regression.sh`. Desplegar la corrección acotada, comprobar salud, `configured=true`, `openaiConfigured=true` y `transportMode=real` en ambos accesos. Si falla el despliegue, restaurar la revisión y configuración anterior y mantener voz bloqueada.
- [x] Verificar el [único intento real al destino terminado en 0816](qa/evidence/fixes/8b47aef/baseline.md#llamada-única-de-producción). La API registró creación, identificador, transmisión, conexión, respuesta y cierre. Twilio informó `completed` y el destinatario confirmó conversación en ambos sentidos. Solo se conservó transcripción del asistente. No se volvió a marcar.

## F05 · P2 · Validar los contactos al crear y editar

**Modificar** `back/api/src/contacts/contacts.service.ts` y `front/src/components/ContactsPanel.tsx`. Crear `back/packages/shared/src/contact-phone.ts` para normalizar el teléfono de forma consistente.

- [x] En `back/test/automations-and-contacts.test.cjs` y `qa/automation-editor.mjs`, probar alta y edición con «abc» y correo válido, prefijo incompleto, correo mal formado, número válido con espacios y contacto con solo correo.
- [x] Normalizar a E.164, admitir móvil chileno local válido y rechazar un campo no vacío inválido aunque el otro sea válido. Validar el resultado de combinar el registro guardado con un PATCH parcial. Exigir al menos una vía válida. No seleccionar llamada si solo hay correo.
- [x] Mostrar el error junto al campo sin borrar el borrador. Marcar destinos antiguos inválidos para corrección antes de usarlos. Ejecutar `(cd back && npm test)` y `sh qa/regression.sh`. Esperar HTTP 400 para datos inválidos enviados directamente, ningún cambio persistido y recuperación del contacto válido tras F5.

## F06 · P2 · Historial y resultados por obra

**Modificar** `back/api/src/automations/automations.service.ts`, `front/src/components/AutomationsPanel.tsx` y `front/src/lib/api.ts`.

- [x] Extender `qa/automations.mjs` y `qa/automation-editor.mjs`. Simular la regla de OC sobre Cordillera y Poniente. Reproducir el mensaje simultáneo de ejecución y descarte.
- [x] Entregar resultados agrupados por `projectId` con nombre, evaluados, coincidencias, modo, estado y `runId`. Mostrar Cordillera 3 → 1 y Poniente 0 → 0 para la muestra original. Rotular el resumen global y cada fila del historial. Diferenciar simulación, ejecución, intentos y entrega comprobada.
- [x] Asociar cada gestión con regla, OC, canal, destinatario autorizado, hora, respuesta y motivo de fallo. Ejecutar `sh qa/regression.sh`. Confirmar que `DRY_RUN` registra la simulación sin generar envíos y que dos activaciones concurrentes no duplican la gestión. Validar separación con Litoral.

## F07 · P2 · WhatsApp y verificación de canales

**Modificar** `front/src/components/{WhatsappPanel,WhatsappWebPanel}.tsx`, `back/api/src/whatsapp/whatsapp.service.ts` y `back/api/src/omnichannel/email-channel.service.ts`. Revisar el worker en `back/worker-wa/src/`.

- [x] Extender `back/test/whatsapp.test.cjs`, `qa/communications-browser.mjs` y `qa/communications-signals.mjs`. Verificar QR pendiente, conectado, desconexión durante envío y reconexión con borrador.
- [x] En `QR_READY` mostrar «Falta vincular WhatsApp», ofrecer vinculación solo a quien tenga permiso y deshabilitar envío. En `CONNECTED` comprobar además permiso y obra. Distinguir en cola, enviado, entregado, fallido y estado desconocido según la evidencia del proveedor. No convertir una falla real en éxito simulado.
- [x] Ejecutar `(cd back && npm test)` y `sh qa/regression.sh`. Ensayar recepción y respuesta con el proveedor de prueba. Verificar la relación con F06, el paso de WhatsApp a correo y la respuesta simulada. **Prueba externa omitida por indicación del usuario** al no disponer de cuenta de trabajo. La entrega real de ambos canales queda sin verificar.

## F08 · P3 · Sugerencias por constructora

**Modificar** `front/src/components/AssistantPanel.tsx`, `front/src/App.tsx` y `qa/workspace-browser.mjs`.

- [x] Reproducir en Litoral la pregunta fija sobre «Edificio Oficinas Cordillera». Verificar que la respuesta original se limitó a Puerto. Clasificarlo como error de contenido.
- [x] Generar las sugerencias desde las obras autorizadas de la sesión, usar una pregunta genérica si no hay obras y descartar sugerencias, citas y respuestas pendientes al cambiar de identidad.
- [x] Ejecutar `sh qa/regression.sh`. Confirmar que Litoral solo muestra PTO-01 en cartera e IA. El enlace de CORD-01 debe mostrar «Obra no disponible» y las rutas de datos de esa obra devolver 403 o 404 sin contenido de Andes. Revisar usuarios, contactos, reglas, ejecuciones, llamadas, mensajes y ERP.

## F09 · P3 · Operación desde el celular

**Modificar** `front/src/App.tsx`, `front/src/components/{ProjectsPanel,WeeklyPlanPanel,AssistantPanel}.tsx`, `front/src/planning/{RealPlanningView.tsx,planning.css}` y la vista Lookahead recuperada en T0.

- [x] Crear `qa/field-mobile.mjs` y registrarlo en `qa/regression-browser.mjs`. Capturar a 390 × 844 la primera pantalla y el flujo completo de Jefatura, Bodega y Prevención. Comparar con los 319 px de menú inicial.
- [x] Compactar el menú sin ocultar la obra ni el rol. Priorizar «Ver bloqueos», «Recibir material» y «Reportar urgencia» según el perfil. Mantener legibles «Actualizar», «Conectado» y «Semana 2». Procurar áreas táctiles de al menos 44 × 44 px para acciones principales.
- [x] Ejecutar `(cd front && npm run build)` y `sh qa/regression.sh`. Comprobar el acceso inicial a la acción principal, las etiquetas, el foco y el área táctil a 320, 390 y 768 px sin desborde de página. Simular el espacio ocupado por el teclado reduciendo el alto útil a 400 px. El usuario eligió emulación de móvil en lugar de una prueba física.

## T2 · Regresión, despliegue y decisión final

Desde la raíz, con Node 22, Docker Compose, dependencias locales y Chromium disponibles, usar la [guía de regresión](qa/README.md). Los comandos siguientes corresponden a la fase de implementación y se ejecutan contra entornos desechables.

```sh
(cd erp && npm test)
(cd back && npm test && npm run typecheck)
(cd front && npm test && npm run typecheck && npm run build)
sh qa/d03-upgrade.sh
FROM_MAIN=1 sh qa/d03-upgrade.sh
sh qa/dispatch-upgrade.sh
FROM_0008=1 sh qa/dispatch-upgrade.sh
sh qa/regression.sh
sh qa/preproduction.sh
# Con un respaldo confiable de 0008 fuera del repositorio
sh qa/anonymous-upgrade.sh /ruta/privada/postgres.dump
```

- [x] Exigir salida 0 en cada comando y el mensaje final de regresión `HTTP, database, browser, communications and access log checks passed`. Comprobar que se ejecutaron las nuevas suites. Probar migraciones también desde una copia anonimizada de la revisión identificada en T0.
- [x] Validar en preproducción local aislada la secuencia completa con datos frescos. Comparar stock, atender solicitud, actualizar partida, publicar y acusar HSE, consultar IA, seguir al proveedor y entrar como Litoral. Conservar las pruebas externas separadas de la regresión simulada.
- [x] Preparar respaldo y reversión. Desplegar migraciones compatibles antes de la API, después worker y frontend según dependencia. Si hay pérdida de alertas, duplicación de movimientos o mezcla de datos, suspender el flujo afectado y volver a la versión compatible sin borrar eventos ni comprobantes.
- [x] Publicar en `qa/evidence/fixes/<revision>/` la matriz antes/después con las nueve incidencias, las seis HU, responsable, evidencia, tiempos y estado. Una prueba simulada no acredita una entrega real. Diferenciar fallo, bloqueo externo y prueba pendiente.
- [x] **Decisión de salida.** Las nueve incidencias tienen cobertura en el alcance acordado. QA recomienda una demo guiada con canales simulados. Mantener en espera el piloto operativo hasta comprobar entregas externas y conciliación de inventario en un entorno autorizado. [Evidencia y límites](qa/evidence/fixes/cccbdc3/README.md).
