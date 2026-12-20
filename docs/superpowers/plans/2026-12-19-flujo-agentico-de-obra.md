# Plan de implementación del seguimiento agéntico de obra

> **Estado** · Implementación local verificada con simuladores y un ensayo privado con canales reales. La discrepancia de obra quedó en revisión para jefatura. [Configuración operativa](../../seguimiento-de-obra.md#coordinación-continua) · [Prueba reproducible](../../../qa/README.md#continuous-supply-rehearsal).

**Objetivo** · Que Dextraba detecte un faltante, coordine a terreno, bodega y proveedor, consiga un compromiso verificable y acompañe la entrega hasta el cierre por jefatura, incluso si nadie tiene la web abierta.

**Arquitectura** · Extender las automatizaciones y el seguimiento semanal de NestJS. PostgreSQL conservará el caso, los intentos y el próximo paso. El agente conversará y extraerá evidencia. El servidor decidirá a quién contactar, cuándo detenerse y qué cambios están autorizados.

**Tecnología** · TypeScript, NestJS, Prisma, PostgreSQL, BullMQ y Redis para WhatsApp, Twilio Voice, OpenAI Live, React, Vite, node:test y Playwright.

**Referencias** · [Plan del producto](../../../PLAN.md) · [Ciclo de abastecimiento](../../seguimiento-de-obra.md) · [Canales y ensayo de voz](../../referencia-tecnica.md) · [Pruebas de integración](../../../qa/README.md).

## Recorrido que debe funcionar

El ciclo se configura con los datos de cada obra. La tabla usa un ejemplo reproducible con la [planilla de sanitarios](../../ejemplos/sanitarios-cordillera.csv) y fechas de prueba vigentes. La partida SEM-01 del cuarto piso necesita 20 WC, hay 5 en bodega y la OC-412 tiene 15 pendientes. En operación el saldo se calcula con la demanda y las existencias vigentes. La autorización para consultar al proveedor permite pedir una fecha, cantidad y horario. Cualquier compra, gasto adicional o modificación del plan conserva la aprobación humana correspondiente.

| Momento | Trabajo del agente | Evidencia que permite avanzar |
| --- | --- | --- |
| 1. Anticipar | Cruzar la semana con existencias y OC. Asociar un reporte de Cristopher al mismo faltante si coinciden obra, frente y material. | Un caso abierto por las 15 unidades, con referencia a la partida y a la OC. |
| 2. Comprobar | Pedir a Pancho que contraste el stock físico y las guías pendientes. Si ya se cubrió la necesidad, cancelar el contacto pendiente. | Respuesta de bodega o movimiento registrado. Una discrepancia sin respaldo pasa a revisión. |
| 3. Coordinar | Consultar a Miguel por el saldo vigente. Si faltan datos, pedirlos durante la misma conversación. | Fecha, franja horaria, cantidad y respuesta textual atribuible al proveedor, o un motivo concreto de escalamiento. |
| 4. Decidir | Enviar a Claudio un resumen con pendiente, compromiso, riesgo, responsable y próxima acción. Preparar la tarea de Adquisiciones. | Jefatura puede revisar el caso. El rol autorizado valida la gestión y el compromiso con su respaldo. |
| 5. Seguir | Vigilar el vencimiento y los ingresos. Si llegan 6 unidades quedan 9. Si venció el plazo, informar una vez a jefatura con el saldo actualizado. | Dos guías distintas por 6 y 9 completan el saldo. Cada guía se aplica una sola vez. |
| 6. Verificar | Reunir comprobantes, pedir verificación y comunicar a Cristopher el resultado que corresponda. | Tarea cumplida y verificada, sin otros pendientes ni bloqueos de seguridad vinculados. No emitir una orden automática de inicio de faena. |

**Resultado esperado** · En cada paso se puede contestar qué falta, quién lo está resolviendo, cuándo vence y qué evidencia existe. Si el agente se detiene, la bandeja muestra el motivo y el responsable. El ciclo continúa con otros casos independientes.

## Restricciones generales

- La vigilancia se habilita expresamente por obra y regla. Las reglas existentes conservan su comportamiento. Revisar una planilla, publicar sin avisos o simular una regla nunca inicia comunicaciones reales.
- Cada acción usa empresa, obra, actor vigente, destinatario inequívoco y modo de transporte autorizado. Revalidarlos antes de cada efecto. Respetar horarios de obra, feriados, preferencias de canal y pausas.
- Distinguir mensaje en cola, envío aceptado, respuesta recibida, compromiso validado, recepción y cierre. Un compromiso no aumenta existencias. El ERP conectado sigue siendo de lectura.
- El piloto usa datos ficticios y una lista cerrada de participantes. Guardar números completos, identificadores del proveedor, transcripciones y secretos solo en sistemas privados con acceso restringido. Evitar incorporarlos al repositorio, a los datos de ejemplo o a capturas públicas.
- Las frecuencias y límites que siguen son propuestas iniciales. La vigilancia continua no implica llamadas recurrentes a una persona.

## Cinco riesgos que deben probarse

| Riesgo | Conducta exigida | Tarea |
| --- | --- | --- |
| El evento y dos procesos detectan simultáneamente la misma OC | Una sola gestión y un solo intento por canal y etapa, incluso tras reiniciar | 2 |
| El contacto está duplicado, cambia de obra o desactiva el canal | Frenar el envío y mostrar qué debe corregirse | 1 y 3 |
| Twilio devuelve `completed` pero solo habló el asistente | Conservar el intento sin inferir una promesa ni remarcar | 4 |
| Llega material mientras se espera una respuesta o vence el plazo | Recalcular el saldo y descartar acciones desactualizadas | 5 |
| Aparece una urgencia de seguridad durante la coordinación | Preservar el reporte y bloquear la liberación hasta la resolución autorizada | 3 y 5 |

## Evidencia de implementación

La versión de código y pruebas `5becf1d` integra los agentes, los canales y la interfaz. La coordinación ejecuta decisiones especializadas de planificación, terreno, bodega, adquisiciones y logística en la API. El modelo conversacional participa en la voz y la interpretación. Las reservas, los saldos, los límites y los permisos dependen de registros verificables. No se entrenan modelos con las respuestas del equipo.

| Comprobación | Resultado |
| --- | --- |
| Compilación, tipos y pruebas del piloto corregido | 301 de backend, 94 de interfaz, 5 de ERP y 6 de control privado superadas. Pasaron los 49 controles de automatizaciones por API y la simulación con reinicio |
| Caso sintético `cmxv4h2gz0005mebu0xtiwhgy` | Dos procesos, reinicio durante la llamada y una sola reserva. Fases de 738 y 4998 ms con reloj simulado. Saldo 15 → 9 → 0 |
| Obra y contactos configurables | Revestimiento en segundo piso, 42 cerámicos, 8 disponibles, guías por 14 y 20. Saldo 34 → 20 → 0, una llamada y cinco WhatsApp simulados en 1179 ms en la corrida final |
| Respuestas reales del equipo | Tres WhatsApp enviados. Terreno y bodega respondieron sin código. El agente avisó a jefatura y, con autorización, hizo una única consulta informativa de 68 segundos por Twilio con GPT Live 1.2 y la voz Coral. No se formalizó una compra ni se registró una recepción. |
| Recuperación | Correcciones, silencio, revocación, feriados, cambios de saldo nocturnos y bloqueo de seguridad probados. Se verificó el rechazo de una segunda llamada de ensayo tras reiniciar |

La recuperación funciona con la web cerrada si la API y PostgreSQL están disponibles. El canal real de WhatsApp requiere además el worker y Redis. La fuente ERP se vuelve a consultar al cargar una nueva semana. El piloto de campo debe medir cuánto se acorta el intervalo entre detectar el faltante, obtener el compromiso y comprobar la recepción. Comparar con semanas equivalentes y contar contactos duplicados, revisiones pendientes y demoras evitadas solo cuando existan fechas verificadas.

## Punto de partida antes de esta entrega

La revisión incluye cambios locales aún en desarrollo. Al comenzar la implementación, contrastar la rama de trabajo con el código integrado y confirmar la disponibilidad de las migraciones de historial y seguimiento. Las rutas propuestas parten de la raíz del repositorio.

- `AutomationsService.processDueWork()` despierta cada 15 segundos para atender ejecuciones diferidas y gestiones en espera. Falta descubrir de forma periódica las órdenes abiertas que requieren atención. El índice de la migración `0005` solo protege gestiones activas por regla y entidad.
- La carga semanal ya deduplica demandas y emite `WEEKLY_PLAN_SHORTAGE` al publicar con avisos. El contacto de una restricción semanal puede resolverse solo por especialidad aunque exista una OC identificada.
- WhatsApp ya correlaciona respuestas mediante teléfono, obra y código de intento. La vía de voz inicia la llamada, pero pierde su identificador al devolver el resultado a la misión. El historial de voz permite hacer esa conciliación.
- `FollowUpService` y `supply-lifecycle.ts` ya separan compromiso, recepción, cumplimiento y verificación. La tarea genérica que crea una misión al terminar puede quedar separada de la traba. Vincular una tarea prematura también altera cómo el sistema interpreta la cobertura. Reutilizar la tarea autorizada.

## 1. Definir participantes, permisos y vista previa

**Archivos** · `back/packages/database/prisma/schema.prisma`, `back/packages/shared/src/index.ts`, `back/api/src/ai/assistant-catalog.json`, `back/api/src/contacts/contacts.service.ts`, `back/api/src/automations/automations.service.ts`, `front/src/lib/api.ts` y `back/test/automations-and-contacts.test.cjs`.

| Participante del ensayo | Función | Identidad propuesta | Canal previsto |
| --- | --- | --- | --- |
| Cristopher · ••7258 | Obrero que informa la necesidad y recibe el estado del frente | Nuevo cargo `FIELD_WORKER` | WhatsApp individual |
| Pancho · ••3526 | Bodeguero que confirma existencias y registra las guías | `WAREHOUSE_KEEPER` | WhatsApp individual y bodega web |
| Miguel · ••0816 | Proveedor de insumos vinculado explícitamente a la OC del ensayo | Contacto externo `SUPPLIER` | Una llamada de voz |
| Claudio · ••0787 | Jefe de proyecto que recibe el resultado y verifica | `SITE_CHIEF` como equivalencia propuesta | WhatsApp individual y seguimiento web |

- [x] Verificar que no se elijan contactos ambiguos, teléfonos inválidos, roles compartidos ni proveedores de otra obra. Cubierto por las pruebas de contactos, el monitor y la integración con dos empresas.
- [x] Añadir `FIELD_WORKER` al catálogo y a la migración `0016_continuous_supply`. Mantener las aprobaciones y firmas bajo los roles existentes. En QA se usó una cuenta independiente con administración de obra.
- [x] Hacer que `buildWorkingItems()` propague proveedor, OC y SKU de la demanda local o del ERP. En `resolveActionRecipient()` exigir coincidencia única o persona elegida expresamente. Si la OC ya identifica una empresa, impedir la sustitución por otra que venda ese material.
- [x] Ampliar la vista previa con rol, nombre, teléfono enmascarado, canal, modo y motivo de exclusión. Repetir las pruebas. Debe haber cero envíos y cero escrituras de stock en la vista previa.
- [x] Registrar el esquema, permisos y resolución de contactos en `202a77f`.

## 2. Detectar trabajo continuamente y reservarlo una sola vez

**Archivos** · `back/api/src/automations/supply-monitor.ts`, `supply-agents.ts`, `supply-policy.ts`, `supply-priority.ts`, `supply-source.ts`, una migración aditiva y `back/test/supply-monitor.test.cjs`. Modificar el esquema Prisma, `back/packages/shared/src/automations/types.ts`, `back/api/src/automations/automations.service.ts` y `back/api/src/planning/weekly-planning.service.ts`.

- [x] Probar la concurrencia con reloj controlado en `qa/continuous-supply.mjs`. Un evento, dos escaneos y un reinicio sobre la misma OC producen un caso. Reimportar, pausar y reactivar conserva la reserva.
- [x] Añadir a la regla `continuous` desactivado por defecto, actor de activación, modos autorizados y `nextScanAt`. Permitirlo para una obra concreta con `PO_DELAYED_OR_NO_DISPATCH` o `WEEKLY_PLAN_SHORTAGE`. Reservar la configuración a administración de obra, administración de empresa u operaciones. Mostrar el alcance de las órdenes existentes antes de activar.
- [x] Implementar `scanDueSupply(now: Date): Promise<void>` desde el temporizador existente. Proponer una revisión por minuto, por lotes de 25 y con relevo entre obras. Los eventos abren el caso de inmediato. El escaneo recupera lo pendiente tras reinicios. Las cargas silenciosas permanecen excluidas del disparador semanal.
- [x] Implementar `claimSupplyStep()` con reserva única en PostgreSQL antes del efecto. Identificar el caso por empresa, obra, OC y SKU, o por demanda si no hay OC. Consolidar las partidas de la misma orden sin sumar dos veces el saldo. Guardar las reglas de origen y el ID del caso en cada ejecución. Una nueva demanda tras el cierre requiere un episodio distinto y verificable.
- [x] Definir una transición por hecho verificable. El caso pasa por `CHECK_STOCK → CONTACT_SUPPLIER → VALIDATE_COMMITMENT → TRACK_RECEIPT → VERIFY → CLOSED`. Cada etapa conserva su plazo y responsable. Un estado `REVIEW` exige evidencia para reanudar la etapa interrumpida. Una cancelación invalida los efectos pendientes. Mantener separados el estado de coordinación, el de cada intento y el de inventario.
- [x] Guardar el siguiente paso, plazo y estado de la reserva. Si el proveedor pudo aceptar una solicitud interrumpida, pasar a `REVIEW`. Recuperar automáticamente solo pasos pendientes sin envío previo. Al cambiar el modo de simulación a real, exigir una nueva activación explícita.
- [x] Verificar pausa, feriados, pérdida de permisos y reapertura. Integrado con la coordinación y el seguimiento en `80f7f5b`.

## 3. Vincular a terreno y bodega sin crear conversaciones repetidas

**Archivos** · `back/api/src/whatsapp/whatsapp.service.ts`, `back/api/src/automations/automations.service.ts`, `back/api/src/omnichannel/notification-dispatcher.service.ts`, `back/packages/shared/src/automations/catalog.ts` y `back/test/whatsapp.test.cjs`.

- [x] Comprobar respuestas repetidas, códigos ajenos, grupos, contacto revocado, cambios de cantidad y un accidente en una respuesta de bodega.
- [x] Crear una plantilla pausada de coordinación de faltantes. Enlazar el reporte de Cristopher con la demanda si hay coincidencia única. Si falta la partida o el material, pedir aclaración sin contactar a un proveedor por inferencia.
- [x] Enviar a Pancho una consulta de stock con una referencia interna de intento. Unificarla con el aviso semanal si coinciden destinatario y finalidad. Asociar el chat individual, la obra, el remitente y la hora a una sola consulta abierta. La referencia se conserva internamente. Consumir el resultado de `handleInboundWhatsappReply()` para que esa respuesta no active otra cadena de avisos. Conservar siempre la detección de seguridad.
- [x] Reconsultar existencias y OC. Si hay una guía sin ingresar, solicitar el registro a bodega. Si se confirma el faltante, continuar con el proveedor. Si no hay respuesta, proponer 15 minutos hábiles antes de escalar a jefatura. No modificar inventario a partir de texto libre.
- [x] Comprobar la consulta única y la conservación de las señales de seguridad en `80f7f5b` y `5becf1d`.

## 4. Convertir la llamada en evidencia de despacho

**Archivos** · Crear `back/api/src/automations/voice-result.ts` y `back/test/dispatch-commitment.test.cjs`. Modificar `back/api/src/automations/automations.service.ts`, `back/api/src/automations/automations.controller.ts`, `back/api/src/voice/voice.service.ts`, `back/api/src/voice/voice-realtime.bridge.ts` y `back/api/src/omnichannel/role-simulator.service.ts`.

- [x] Probar eventos de voz sintéticos, días locales, devolución duplicada, fragmentos tardíos, buzón, silencio, ocupación, fechas imposibles, negativas y compromisos condicionales.
- [x] Pasar a `createOutboundCall()` un `requestId` estable por intento. Conservar `call.id` en `MissionAttempt.providerJobId` y marcar el intento real `PENDING`. Conciliar con el historial por empresa, obra, actor, destino, dirección saliente y transporte real. Conservar la validación de firmas. Bloquear el avance manual mientras la llamada esté abierta.
- [x] Para la prueba con llave, añadir `POST /api/v1/automations/missions/:id/trial-call` para administración de empresa. Aceptar `X-Voice-Trial-Key` solo en memoria. Resolver el destino desde la misión en espera de autorización, sin admitir un teléfono en el cuerpo. Reutilizar la reserva de voz existente y el mismo procesamiento de resultados. Probar que la clave incorrecta, otro destinatario y la repetición tras reiniciar producen cero llamadas adicionales. El temporizador nunca debe poder utilizar la llave.
- [x] Implementar `reconcileVoice(mission, attempt, now)` en el ciclo existente. Esperar el cierre del flujo de audio o un margen de 20 segundos después del evento terminal. Si en 15 minutos no hay resultado fiable, dejarlo en revisión. Procesar una sola vez incluso con dos réplicas. Usar únicamente los turnos del interlocutor como evidencia.
- [x] Pedir cantidad, fecha y franja horaria, distinguir salida de planta de llegada a obra y repetir el acuerdo para validarlo. Conservar texto original, fecha ISO, hora local, cantidad, unidad y referencia del intento. Resolver «mañana» desde el día local de la respuesta. Si la cantidad es parcial, exponer el remanente. Ninguna inferencia del modelo suple un dato ausente.
- [x] En operación normal, pasar al siguiente canal autorizado ante falta de respuesta inequívoca. Si el resultado es incierto o se solicita no volver a contactar, detener el envío y dejar una tarea de revisión. En la configuración del ensayo privado, desactivar cualquier segundo contacto con Miguel.
- [x] Verificar con `cd back && npm test` que «Confirmo que llegan 15 unidades mañana entre las 9 y las 11» aporta evidencia, «puede que lleguen» no logra el objetivo y ningún audio del asistente cuenta como confirmación. Registrar `feat(voice): reconcile supplier calls with mission evidence`.

## 5. Llevar el resultado al seguimiento y al cierre

**Archivos** · `back/api/src/automations/automations.service.ts`, `back/api/src/planning/follow-up.service.ts`, `back/api/src/planning/supply-lifecycle.ts`, `back/api/src/planning/weekly-planning.service.ts`, `back/api/src/projects/warehouse.service.ts`, `back/api/src/governance/hse-gates.ts` y `qa/lifecycle.mjs`.

- [x] Probar recepción parcial, la misma guía dos veces, recepción anticipada, vencimiento, cambios durante el cierre del turno y un bloqueo entre cumplimiento y verificación en `qa/continuous-supply.mjs`.
- [x] Asociar la misión con la restricción y guardar la propuesta de compromiso. Antes de autorizar, mostrarla en la alerta. Después, reutilizar la tarea de Adquisiciones ligada a la traba. Evitar crear otra tarea genérica al lograr el objetivo. Exigir respaldo para aceptar o corregir la propuesta mediante `FollowUpService.act()` con `commit`.
- [x] Incorporar `notifyChief` opcional y desactivado por defecto. Registrar el aviso de resultado o escalamiento en la misma transacción que el resultado de misión. Entregarlo con reserva única, horario, modo y destinatario revalidados. Mostrar el acuse real o la falta de confirmación. Si el envío falla, conservar el caso en la bandeja de Claudio.
- [x] Calcular atrasos desde la fecha prometida y el vencimiento local de la tarea, evitando usar su antigüedad como mora. Informar una vez por vencimiento. Releer el saldo antes de cada contacto. Ante una recepción parcial, conservar el pendiente y la promesa original. Ante cobertura, cancelar recordatorios de compra y pasar a verificación.
- [x] Reutilizar `commit → complete → verify` y los bloqueos de seguridad del proyecto. Mantener la recepción parcial y el cierre bajo permisos existentes. Comunicar a terreno el estado verificado. Dejar el ERP en lectura y no sumarle recepciones locales.
- [x] Validar con la regresión la secuencia `15 → 9 → 0`, una tarea autorizada, verificación y un único aviso final. Integrado en `80f7f5b` y `5becf1d`.

## 6. Dar control y visibilidad al equipo

**Archivos** · `front/src/components/AutomationsPanel.tsx`, `front/src/components/WeeklyPlanPanel.tsx`, `front/src/planning/FollowUp.tsx`, `front/src/lib/api.ts`, `back/api/src/automations/automations.controller.ts`, `qa/automation-editor.mjs` y `qa/weekly-browser.mjs`.

- [x] Probar en Chromium la simulación, activación, pausa y recuperación después de recargar a 390 y 1440 píxeles.
- [x] Exponer los modos por canal en `GET /api/v1/automations/catalog`. Mostrar la obra, las coincidencias actuales, el horario, el remitente enmascarado y el efecto de activar la regla. Deshabilitar la ejecución manual en vivo de una regla continua para impedir duplicaciones. Mantener disponible la simulación.
- [x] Mostrar en Seguimiento una cronología que se actualice con `mission_updated` y vuelva a consultar al reconectar. Incluir saldo, última evidencia, responsable, próximo intento, razón de bloqueo y folio. Distinguir una llamada en curso de una respuesta confirmada. Ofrecer pausa, cancelación y revisión con motivo.
- [x] Ejecutar `cd front && npm test && npm run build` y, desde la raíz, `sh qa/regression.sh`. Verificar acciones por rol, lectura en móvil y ausencia de información de otras obras. Registrar `feat(web): expose supply coordination and review controls`.

## 7. Probar el recorrido completo sin contactar a nadie

**Archivos** · Crear `qa/continuous-supply.mjs` y `qa/continuous-supply-browser.mjs`. Integrar en `qa/regression.sh`, `qa/regression-browser.mjs` y `qa/README.md`.

- [x] Preparar una base temporal propia con `qa/compose.yaml`, red interna y proveedores simulados. Usar números ficticios, cuentas independientes y un reloj controlable. Rechazar la ejecución si detecta credenciales reales o un worker ajeno a QA.
- [x] Ejecutar el flujo desde la carga hasta el aviso final. Inyectar la respuesta de voz por el mismo camino de historial y conciliación del transporte real. Probar también el camino de respuestas WhatsApp con su código. Un resultado directo del simulador por sí solo no cubre esta integración.
- [x] Repetir con el navegador cerrado, un reinicio en plena llamada, dos trabajadores simultáneos, contacto revocado, proveedor que no responde, feriado y recepción anticipada. Comprobar que otro caso sigue avanzando si uno queda detenido.
- [x] Ejecutar desde la raíz los tres comandos siguientes. Guardar revisión del código, resultados, tiempos e identificadores de casos ficticios, sin datos personales.

```sh
(cd back && npm test)
(cd front && npm test && npm run build)
sh qa/regression.sh
```

- [x] Exigir cero pruebas fallidas, cero comunicaciones al exterior, cero intentos duplicados y trazabilidad de cada transición. Comprobar la pausa y la recuperación tras reinicio. Registrar `test(qa): rehearse continuous supply coordination end to end`.

## 8. Ensayo real posterior a la implementación

**Condición de inicio** · Las siete entregas anteriores están verificadas en la misma versión candidata. Hay un caso ficticio aislado, una franja de prueba acordada y canales habilitados para los destinatarios previstos. La llamada requiere una acción explícita desde la misión y una llave de un solo uso.

**Preparación de los canales**

- [x] Comprobar el emisor de WhatsApp. El titular del número vinculado es el proveedor y se autorizó usarlo para escribir a las tres personas del equipo. Se confirmó la coincidencia completa con el teléfono de la copia privada. Verificar otra vez al conectar el worker de ensayo.
- [x] Verificar configuración de Twilio, firmas de los callbacks, WebSocket público y acceso al modelo. Se probó el rechazo de firmas inválidas y se comprobó el audio en ambos sentidos durante la llamada.
- [x] Llamar desde la misión de la obra. Ante una diferencia entre planificación, terreno y bodega se autorizó únicamente consultar disponibilidad y plazos. La llamada terminó y se conservó una única reserva. El piloto terminó pausado, sin envíos pendientes ni túnel abierto.
- [x] Revisar los cuatro destinos contra la lista privada del usuario. La vista previa de la copia aislada mostró los tres destinatarios de WhatsApp y **una sola llamada** al proveedor. Se excluyeron terceros, grupos, correo, otras reglas y llamadas de respaldo.

**Recorrido adaptable**

Usar un entorno privado dedicado. Preparar la obra y su plan con los canales aislados. Elegir una única demanda publicada con avisos y registrar su ID, el de la obra, el emisor y los cuatro destinos en la configuración privada de la API. El [procedimiento técnico](../../referencia-tecnica.md#ensayo-privado-de-abastecimiento) indica las variables, el orden de activación y la forma de retirar la autorización. No copiar la llave ni los teléfonos a la planilla, al navegador de pruebas o a Git.

| Orden | Interacción |
| --- | --- |
| 1 | Cristopher recibe por WhatsApp la partida y el material vigentes. Indica con sus palabras qué falta y cuánto, sin tener que escribir un código. Si corrige el dato, la gestión queda en revisión. |
| 2 | Pancho contrasta existencias físicas y guías. Una recepción registrada a tiempo evita llamar. Un saldo distinto o una guía sin ingresar requiere conciliación. |
| 3 | Con el faltante vigente y la autorización de ensayo, el agente se presenta ante Miguel como asistente de IA, explica que es una prueba sin pedido real, escucha y pide solo los datos pendientes. Confirma lo entendido sobre entrega parcial, saldo, día y horario. |
| 3a | Ante discrepancias, se evita solicitar despacho. Con autorización explícita de jefatura para la prueba, se puede averiguar disponibilidad y plazos sin cantidades. El resultado queda en revisión. |
| 4 | Claudio recibe la propuesta o el motivo del escalamiento, el saldo y la siguiente acción. Las guías del ejercicio y su verificación permanecen en la copia aislada. Cristopher recibe el cierre verificado. |

**Resultado del ensayo** · Las respuestas iniciales no incluían el código de la pregunta. Tras retirar el requisito, se recuperaron solo las dos respuestas de los chats consultados, con sus identificadores y horas originales. El aviso a jefatura describió el saldo por verificar. La llamada posterior recogió una estimación informativa. No se recibió confirmación de lectura de jefatura ni se verificó una entrega. El saldo original sigue sujeto a revisión. La prueba de recepción y cierre permanece acreditada solamente en simulación.

**Criterio de éxito** · Un identificador de llamada, audio en ambos sentidos, respuesta de Miguel asociada a su misión y un resumen fiel para Claudio. Si no contesta o falta evidencia, registrar el resultado exacto y escalar sin repetir la llamada. La coordinación de los cuatro roles solo se acredita con los acuses y respuestas correspondientes.

**Cierre y reversión** · Pausar la regla de ensayo, cancelar sus pendientes, retirar la autorización temporal y revisar que no quede ningún envío programado. Conservar evidencia privada y publicar únicamente un resumen anonimizado. Si se detecta un destinatario incorrecto, un duplicado o un cambio de modo, detener el circuito afectado y revisar el historial antes de autorizar cualquier nueva acción.
