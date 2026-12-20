# Del faltante al cierre verificado

La pregunta de jefatura es qué sigue en riesgo y quién debe actuar. En **Trabas y Decisiones** se revisa el faltante y se autoriza su gestión. **Planificación → Gantt y presupuesto → Seguimiento** reúne la fecha comprometida, los movimientos aplicados y el respaldo del cierre.

## Qué cambia en cada paso

| Hecho | Efecto en la obra | Quién lo registra |
| --- | --- | --- |
| Revisión del Excel o CSV | Consulta las existencias sin publicar ni iniciar gestiones. Si falta la demanda, la unidad o la coincidencia de catálogo, identifica la partida sin verificar. | Usuario con escritura en la obra |
| Publicación semanal | Guarda la versión y conserva la Gantt publicada. Una carga repetida actualiza el caso activo de la misma obra, fuente, WBS semanal, material, inicio, frente y turno. Si el catálogo identifica el mismo SKU, alternar entre el nombre y el código conserva el caso. | Usuario con escritura en la obra |
| Autorización de despacho | Confirma el faltante y crea una tarea de Adquisiciones. Mantiene las cantidades y el riesgo. | Administración de obra |
| Decisión económica aprobada | Registra el costo y la recuperación prevista, con folio y tarea. Incluso si recupera todos los días, se debe verificar la ejecución. | Administración de obra |
| Compromiso | Guarda el respaldo del proveedor y la fecha prometida. El material sigue pendiente. | Adquisiciones o administración de obra |
| Recepción local | Registra la cantidad y aplica el ingreso una vez por orden de necesidad. Una recepción parcial deja visible el saldo. Elegir una OC requiere guía y rebaja su saldo local. | Bodega, administración de constructora o gerencia de operaciones |
| Cobertura | Al cubrir la demanda deja de computarse la demora del material. Se mantienen costos aprobados. Una traba sin tareas ni bloqueo de seguridad puede cerrarse por existencias. | Bodega local o comprobación en la siguiente carga del ERP |
| Cumplimiento | Registra comprobante, autor y hora. Una tarea de abastecimiento exige cobertura completa. | Rol responsable o administración de obra |
| Verificación | Registra el resultado de la revisión, autor y hora. La traba cierra al verificar todas sus tareas y despejar las urgencias vinculadas. | Jefatura o administración de obra |

Cada ingreso tiene una clave de reintento. Reutilizarla con datos distintos produce un conflicto. Una guía ya registrada para el mismo material de la obra se rechaza incluso con otra clave. Si se registran varios artículos en una guía, se hace una entrada por material. Los folios y cantidades aplicados se pueden consultar en la tarea.

El ERP conectado es de lectura. Una entrada local queda pendiente de conciliación y no se suma a la existencia que entrega el proveedor. La carga siguiente comprueba la demanda con su saldo actualizado. Esta consulta no certifica que el ERP haya registrado una guía específica.

## Plazo e impacto económico

La columna opcional `atraso_dias` acepta enteros de 0 a 365. Un cero explícito es válido. Con el plazo en blanco o sin una partida vigente, el impacto queda pendiente y la traba no cumple umbrales monetarios por un importe supuesto. Usa `gantt_ref` para vincular una WBS semanal distinta o registra el vínculo manualmente con su fundamento.

La proyección usa el costo diario de la versión publicada. El impacto marginal indica cuánto bajaría el atraso de entrega si se eliminara solo esa traba, descontando las holguras. Dos trabas que empatan en el mismo límite pueden tener impacto marginal cero y seguir atrasando la obra en conjunto. El total se calcula sobre la red completa.

## Seguridad y comunicaciones

Una urgencia HSE vinculada impide liberar la partida y aprobar medidas, descartar la traba o verificar su cierre. También impide reemplazar un plan completo que podría eliminar el vínculo. Acusar recibo conserva el bloqueo. Se requiere una resolución fundamentada por Prevención o administración de obra y, en Lookahead, la liberación técnica de la restricción. Una nueva urgencia vuelve a bloquearla. Un reporte sin partida asociada permite seguimiento sin inferir un frente.

Al publicar, los avisos quedan desactivados por defecto. Para activarlos, administración de obra revisa los destinatarios directos, los modos de llamada o WhatsApp y las reglas aplicables antes de autorizar la carga. Una regla puede resolver destinatarios adicionales al ejecutarse. Una reimportación de la misma traba activa ya gestionada omite el reenvío.

Los avisos por decisión económica siguen las reglas de notificación de decisiones. La aprobación guarda un aviso único en la misma transacción. Tras un reinicio, la API recupera los pendientes. Si la entrega real quedó incierta, el estado `REVIEW` requiere revisar el proveedor antes de repetir la comunicación.

## Coordinación continua

Para configurar el equipo completo y ensayar las automatizaciones, sigue la [guía de alta de la constructora y prueba de punta a punta](empresa-y-ensayo.md).

La migración `0016_continuous_supply` incorpora el cargo de obrero y conserva el estado de cada coordinación en PostgreSQL. Las reglas existentes siguen con su configuración anterior. Cada regla continua se guarda pausada y se activa por obra en **Automatizaciones → Coordinar abastecimiento**. La simulación muestra qué órdenes y personas coinciden, los teléfonos enmascarados, los motivos de exclusión y los modos de los canales.

1. En **Responsables de esta regla** elige titulares de terreno, bodega y, para el resumen opcional, jefatura. Si hay una sola persona activa para un cargo puedes usar la opción automática. En Contactos vincula al proveedor con la empresa de la orden. Verifica que los teléfonos sean distintos antes de activar.
2. Elige entre faltantes semanales publicados con avisos y órdenes abiertas atrasadas o sin despacho. Para ensayar el ciclo con el navegador cerrado usa ambos canales en modo simulado. Para contactar por WhatsApp real se necesita administración de empresa u operaciones con emisor vinculado. El piloto de voz requiere administración de empresa.
3. Revisa las coincidencias y el horario. La activación incluye órdenes ya abiertas. La API revisa reglas cada minuto y vuelve a los casos pendientes cada 15 segundos, por lotes de hasta 25. Procesa hasta cuatro obras en paralelo. La carga semanal también despierta el seguimiento. Las fechas y el stock del ERP se actualizan al consultar la fuente en una nueva carga.
4. Abre **Automatizaciones → Seguimiento de obra**. La prioridad considera fechas de necesidad, tareas y compromisos, existencias y efecto en la ruta crítica. La cronología separa intentos, respuestas, guía, aprobación y verificación. Pausar detiene la regla. Cancelar requiere motivo y conserva lo ocurrido. Un envío ya aceptado por el canal puede seguir su curso.

| Agente | Evidencia de entrada | Decisión y retorno al equipo |
| --- | --- | --- |
| Planificación | Demanda, OC, SKU, existencias asignadas, calendario y ruta crítica | Ordena casos por riesgo dentro del lote de la obra. Agrupa las partidas de una orden y evita repetir contactos por una reimportación. |
| Terreno | Respuesta individual de texto libre a una pregunta vigente de la partida | Pide una aclaración cuando faltan datos. Una corrección deja la gestión en revisión. |
| Bodega | Stock registrado, confirmación física y guías | Solicita registrar guías pendientes. Un cambio de saldo previo a la llamada interrumpe la consulta. El plazo de respuesta es de 15 minutos hábiles. |
| Adquisiciones y voz | Proveedor de la OC y turnos de voz del interlocutor | Pregunta cantidad, fecha y hora. Distingue despacho de llegada, muestra lo que queda sin compromiso y conserva la evidencia para validación humana. |
| Logística | Tareas autorizadas, fecha prometida, entregas parciales y alertas HSE | Actualiza el saldo con las recepciones, informa a jefatura una vez por vencimiento habilitado y comunica el cierre verificado a terreno. |

Si cambia el emisor, se pierde el permiso o el canal queda incierto, revisa la pausa o el motivo en la bandeja. Corrige la asignación y aporta el respaldo antes de reanudar. Tras un contacto incierto se conserva la reserva y la gestión continúa con validación humana. Una llamada sin respuesta comprobada solo puede pasar a WhatsApp cuando se eligió ese respaldo y se opera fuera del ensayo restringido. Una solicitud de baja detiene el contacto.

La aprobación de la alerta crea la tarea. Adquisiciones puede aceptar o corregir la fecha con evidencia. Solo las guías y la conciliación de existencias modifican la cobertura. Si llegó todo antes de que se creara una tarea o solo se gestionaba una orden, **Verificar recepción** pide respaldo de jefatura o administración de obra. Las tareas existentes siguen requiriendo cumplimiento y verificación. La liberación de un bloqueo de seguridad requiere al rol habilitado.

[Plan y estado del ensayo](superpowers/plans/2026-12-19-flujo-agentico-de-obra.md) · [Prueba aislada con escenario configurable](../qa/README.md#continuous-supply-rehearsal).

## Integración y actualización

Las rutas llevan el prefijo `/api/v1` y la sesión de la persona que opera.

| Ruta | Entrada |
| --- | --- |
| `GET /automations/supply?projectId=…` | Casos, prioridad, evidencia, plazos e historial de la obra |
| `GET /automations/supply/team?projectId=…` | Titulares disponibles por cargo, teléfono enmascarado y motivo de exclusión. Administración de obra, administración de empresa y Operaciones pueden consultarlos. |
| `POST /automations/supply/:id/action` | `CANCEL`, `RESUME` o `VERIFY_RECEIPT` con un `reason` |
| `POST /automations/missions/:id/trial-call` | Administración de empresa, misión en espera de autorización, encabezado privado de ensayo y cuerpo vacío |
| `POST /planning/weekly/review` | Formulario con `projectId` y `file` |
| `GET /planning/weekly/recipients?projectId=…` | Reglas y destinatarios aplicables |
| `POST /planning/weekly/upload` | Formulario de revisión con `autoDispatch` opcional |
| `POST /planning/weekly/alerts/:id/action` | `action` y, si el saldo cambió, `expectedShortageQty` revisado |
| `POST /planning/projects/:projectId/constraints/:id/estimate` | `wbsCode`, `slipDays`, `evidence`, `expectedUpdatedAt` |
| `POST /projects/:projectId/material-receipts` | `material`, `quantity`, `idempotencyKey` y, para imputar a una OC, `purchaseOrderId` y `guide` |
| `POST /planning/projects/:projectId/tasks/:id` | `action` con valor `commit`, `complete` o `verify`, más `evidence`. Para comprometer se agrega `promisedDate` en formato AAAA-MM-DD. |

Aplica las migraciones del repositorio antes de iniciar la nueva API. La revisión `0013_histories` conserva cargas, llamadas y avisos de decisión en PostgreSQL. El inicio puede importar los JSON anteriores disponibles. Los registros ya descartados de esos archivos no se pueden reconstruir con esta importación. La revisión `0014_supply_lifecycle` vincula tareas con decisiones previas y marca para revisión los atrasos automáticos de faltantes abiertos. Los cierres históricos sin una relación comprobable entre tarea y traba requieren revisión individual.

[Instrucciones de QA y pruebas reproducibles](../qa/README.md) · [Recorrido de Cordillera](../README.md)

## Decisión de jefatura después de la llamada

El primer aviso a jefatura informa una discrepancia. La consulta posterior es una conversación distinta. Se inicia cuando la llamada informativa tiene respuesta verificable, ya se enviaron los agradecimientos a terreno y bodega y sigue abierto el mismo caso. La reserva de voz se conserva. El flujo continúa por WhatsApp sin volver a llamar al proveedor.

### Ejemplo de Edificio Alerce

El plan requiere 42 unidades de cerámicos esmaltados. Terreno informa que faltan 30. Hay 8 en el registro y bodega cuenta 6, dos menos. El proveedor informó disponibilidad y estimó una entrega en tres días, entre las 09:00 y las 12:00. Queda por determinar si las 30 unidades ya descuentan las existencias. El agente informa estos datos a jefatura y pregunta cómo proceder. El plazo es orientativo y no constituye un compromiso de entrega.

| Respuesta de jefatura | Acción del agente | Qué queda registrado |
| --- | --- | --- |
| 1 · Nuevo conteo | Pregunta a bodega cuántas unidades utilizables hay físicamente. | El nuevo conteo queda separado del registro y de la respuesta inicial. |
| 2 · Faltante neto | Pregunta a terreno cuánto falta después de descontar las existencias. | La respuesta queda identificada como faltante neto. |
| 3 · Ambas | Solicita las dos comprobaciones y reúne los resultados. | Cada respuesta conserva el rol, la pregunta y su evidencia. |
| 4 · Preparar propuesta | Genera un borrador interno para la misma jefatura que respondió. | La decisión y el borrador quedan en el caso sin crear tareas para Adquisiciones. |
| 5 · Pausar | Agradece la respuesta y detiene las consultas de este caso. | El caso queda en revisión sin cancelar el seguimiento de otras partidas. |

Jefatura puede responder con el número o con sus palabras. Si solicita una comprobación, el agente agradece cada respuesta y vuelve a jefatura con los resultados para elegir entre propuesta y pausa. La segunda decisión cierra la ronda de consultas. Un mensaje de compra solo puede dar lugar a una propuesta interna. El agente no emite órdenes, reserva material, compromete gastos ni modifica el inventario.

### Alcance y recuperación

El piloto acepta únicamente mensajes directos del contacto asignado durante la ventana de la pregunta pendiente. Un texto anterior, reenviado, de otro rol o ajeno al caso no constituye una decisión. Una respuesta ambigua admite dos aclaraciones. Las consultas tienen un plazo de 15 minutos hábiles sujeto al corte del piloto. Si falta una cifra, se informa como pendiente. Sin una decisión concluyente, el caso pasa a revisión manual. Una solicitud de no contacto o una alerta crítica interrumpe el seguimiento automático.

Cada pregunta tiene una reserva única en la obra. Tras un reinicio, se conserva la empresa, la llamada y la evidencia. Las decisiones se registran con folio. El panel privado muestra el avance y las respuestas, incluidas las aclaraciones. El registro de cada ensayo con nombres y respuestas reales se mantiene en el informe privado de operación.

### Demo en vivo con cuatro personas

Desde **Automatizaciones → Demo en vivo**, un administrador con la llave de operador puede ver el QR, activar el seguimiento y consultar e imprimir el informe. El ensayo usa la obra aislada que aparece en la pestaña. El botón de inicio solicita confirmación antes de cualquier envío. La prueba termina con la decisión de jefatura, sin un quinto participante.

| Turno | Respuesta de ejemplo | Qué hace el agente |
| --- | --- | --- |
| Terreno | «30 unidades» | Registra el faltante inicial y agradece. |
| Bodega | «Si hay todo disponible» y luego «6» | Pide una cifra solo si falta y compara el conteo con el registro de 8 unidades. |
| Proveedor por voz | «Tengo disponibilidad en tres días, de nueve a doce» | Informa el plazo estimado a jefatura sin pedir una cantidad ni reservar. |
| Jefatura | «3» | Envía dos consultas de verificación. |
| Bodega | «si hay 5» | Reconoce 5 unidades y calcula 3 menos que en el registro. |
| Terreno | «2 cajas» | Confirma 2 cajas en el primer acuse, conserva la unidad y agradece. |
| Jefatura | «4» | El borrador queda para su revisión. La alternativa «5» deja la gestión en pausa. |

Los ejemplos sirven para el ensayo. El sistema procesa lo que contesta cada persona en vivo. «1 caja», «2 cajas» y «3 cajas» son respuestas completas e independientes. Al recibir una cantidad clara en otra unidad, se registra el valor con su unidad y se deja pendiente solo la equivalencia. El agente nunca suma las respuestas ni resta cajas a unidades. Las decisiones numéricas de jefatura se interpretan como opciones.

Al cerrar, se conserva el historial original y se detienen los envíos. Si el ensayo aislado anterior tenía un borrador final y una única tarea pendiente de Adquisiciones asociada, el servicio reasigna esa revisión a Jefatura y registra la corrección una sola vez. Las conversaciones y sus acuses se conservan intactos.

### Reiniciar desde la demo

Al terminar la ronda, el botón **Reiniciar ensayo** prepara la misma obra con los cuatro participantes, repone los saldos de prueba y abre una hora nueva. El informe y las respuestas anteriores se consultan en **Ver ensayo anterior**. Si WhatsApp se desconectó, el QR se muestra en la misma pestaña. Para contactar al equipo se requiere confirmar **Activar seguimiento**. La nueva ronda conserva su propio límite de llamadas y los mensajes de otra ronda no sirven de respuesta.
