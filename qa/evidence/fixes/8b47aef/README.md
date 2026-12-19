# Destraba · Revalidación en producción

**19 de diciembre de 2026 · [dextraba.cl](https://dextraba.cl) · revisión 8b47aef**

**Demo guiada con canales simulados — LISTA CON AJUSTES MENORES.** El recorrido probado permite explicar el faltante, abrir la partida desde la consulta ejecutiva y gestionar una urgencia hasta su cierre. El **piloto en obra sigue pendiente** por la entrega externa y la operación con inventario real.

**Seguimiento posterior.** El destinatario confirmó conversación en ambos sentidos en la llamada previa al despliegue. El [cierre de las ocho tareas](../cccbdc3/README.md) incluye la simulación de terreno, el ajuste móvil de Bodega y la decisión de omitir los envíos reales de WhatsApp y correo. La tabla conserva el alcance de la revisión de producción.

La [línea base](baseline.md) documenta los cambios de versión y la llamada única. El [registro de verificación](verificacion.md) identifica las publicaciones, tiempos y pruebas. Los puntajes de valor estiman utilidad operativa sobre cinco. No se midieron horas ahorradas en terreno.

## Seis historias después del despliegue

| HU y rol | Funcionalidad | Valor | Resultado observado y evidencia |
|---|---|---|---|
| 01 · Administración y Bodega | PARCIAL | 4/5 | [ERP](final-erp.png) mostró SEM-01 en piso 4 con 20 requeridos, 5 disponibles y 15 faltantes. OC-412, saldo 15 de Sanitarios del Pacífico S.A., sin fecha confirmada. [Bodega](final-bodega.png) recuperó la bandeja y el [formulario de recepción](final-recepcion.png). La entrega y los escenarios de caída y recuperación se ensayaron en un entorno aislado. |
| 02 · Jefatura y Administración | PASS | 4/5 | B-S2 en piso 3 requiere 6, hay 5 y [falta 1](final-erp-actualizado.png). Las dos sesiones observaron la modalidad cambiada y luego restituida tras F5. Se conservó la [autoría](final-persistencia.png), se rechazó la [fecha inválida](final-validacion.png) y se actualizó el ERP. Quedaron 6 bloqueos y 0 de 13 restricciones liberadas en v4. |
| 03 · Administración | PARCIAL | 3/5 | Cuatro contactos. [Teléfono inválido](final-contacto.png) rechazado sin enviar el alta. [Simulación por obra](final-simulacion.png) sin envíos. [Twilio](baseline.md#llamada-única-de-producción) completó una llamada antes de esta publicación. [Voz protegida](final-voz.png) después del cambio. WhatsApp espera vinculación y la entrega de correo queda sin verificar. |
| 04 · Prevención y Administración | PASS | 5/5 | [HSE-001](final-alerta.png) llegó desde la partida B-S1 a Decisiones sin F5 en 1,815 s. Administración acusó y [cerró el simulacro](final-cierre.png). El cierre persistió y se vio desde Prevención. El directorio de Prevención estaba en modo de lectura. |
| 05 · Administración | PASS | 4/5 | [15 de 15 respuestas](final-consultas.png) en 427–644 ms. Separan cero días de atraso CPM, seis bloqueos y el faltante de un WC de B-S2. La [cita](final-cita.png) abre la partida. SEM-01 se comparó en vista previa. El asistente avisó que no había plan semanal publicado con cantidades verificadas. |
| 06 · Administración de Litoral y perfiles de terreno | PASS en alcance probado | 4/5 | PTO-01 como única obra. [Acceso de Andes bloqueado](final-aislamiento.png), sin ERP configurado ni datos de Andes en los listados revisados. [Preguntas de Puerto](final-litoral.png) y respuesta acotada. A 390 × 844, navegación de 52 px sin desborde de página en los tres perfiles de terreno. |

## Nueve incidencias

Los códigos HTTP se refieren a la API bajo `/api/v1`. La columna inicial combina los controles anteriores y la primera reproducción.

| ID y responsable | Reproducción y fallo anterior | Corrección desplegada y verificación |
|---|---|---|
| F01 · P0 · Prevención y API | En /consultas, clasificar un aviso crítico devolvía 201 y ambas sesiones seguían sin alertas. | La clasificación sigue como borrador. Publicación desde terreno o checklist, acuse y cierre devolvieron 201 en las tres operaciones del simulacro. [Prueba](../../../hse-browser.mjs) y [reinicio](../../../hse-restart.mjs). |
| F02 · P1 · Planificación e IA | Preguntar por Cordillera. Una respuesta original informó 10 WC. | La API calcula por obra y versión, distingue el saldo de la OC de la necesidad de cada frente y vincula las fuentes. [Cálculos y consultas](../../../erp-browser.mjs). |
| F03 · P1 · Infraestructura | /llamadas y /dev-test. POST de voz respondía 503. | El usuario repuso el token y redesplegó. La llamada recibió 201. Ambos paneles nuevos explican la llave de ensayo. El historial de voz en disco temporal sigue expuesto a pérdidas en un redeploy. |
| F04 · P1 · Bodega | CORD-01 carecía de controles de recepción y el listado interno devolvía 404. | Listado 200, recepción y despacho interno separados del contacto a proveedores. [Ensayo aislado](../../../warehouse.mjs) con folio, saldo, reservas, concurrencia y reintento. La recepción local queda pendiente de conciliación con el ERP de lectura. |
| F05 · P2 · Directorio | En /contactos se aceptaba abc con correo válido. | Se conserva el borrador y se bloqueó el envío en producción. El servidor rechazó datos inválidos con 400 en [alta y edición aisladas](../../../automation-editor.mjs). |
| F06 · P2 · Operaciones | La regla de OC en /automatizaciones mezclaba obras en el resumen. | Simular devolvió 201. Cordillera 3 → 1 y Poniente 0 → 0 con total global. Se conservó la regla pausada. [Cobertura](../../../automations.mjs). |
| F07 · P2 · Integraciones | /whatsapp respondía 200 con QR_READY y entrega incierta. | Se informa que falta vinculación y que la demo limita el envío. Cola, aceptación y entrega quedan diferenciadas. [Pruebas con proveedor simulado](../../../communications-browser.mjs). No se vinculó un teléfono personal. |
| F08 · P3 · Asistente | En /consultas de Litoral se sugería Cordillera. | La sugerencia usa Obra Puerto. La consulta devolvió 201 limitada a PTO-01. [Cambio de sesión](../../../workspace-browser.mjs). |
| F09 · P3 · Terreno | En el primer ensayo móvil el menú ocupaba 319 px. | Menú compacto y acciones por rol. [Prueba a tres anchos](../../../field-mobile.mjs) y [Prevención en producción](final-prevencion.png). Teléfono físico fuera del alcance acordado. |

## Recomendaciones para un futuro piloto

1. **Bodega** debe verificar con inventario de ensayo autorizado la recepción, la entrega y la conciliación con el ERP. La revisión automática rechazó las escrituras en producción por riesgo de alterar saldos o contactar a proveedores. No hubo movimientos reales.
2. **Integraciones** debe validar con una cuenta de trabajo y buzón de prueba la recepción, respuesta y comprobantes de entrega. Mantener las cuentas públicas sin autorización de envío real.
3. **Infraestructura** debe persistir el historial de voz fuera del contenedor y ensayar recuperación. La confirmación del destinatario cubre la conversación. Falta evidencia técnica de transcripción entrante. Preservar el respaldo de la base y programar copias periódicas.
4. **Planificación** debe publicar la demanda semanal cuando corresponda, revisar los materiales sin SKU y confirmar con compras la fecha de OC-412. La vista previa por sí sola no alimenta el registro semanal.
5. **QA y terreno** deben medir con un jefe de obra en teléfono físico el tiempo desde Obras hasta identificar faltante, OC y proveedor. El objetivo sigue siendo menos de dos minutos. Verificar también teclado y uso con una mano.
