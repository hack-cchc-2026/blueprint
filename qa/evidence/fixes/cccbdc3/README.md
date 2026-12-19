# Cierre de las ocho tareas de FIX_PLAN

**19 de diciembre de 2026 · rama `codex/fix-plan-produccion` · código evaluado `cccbdc3`**

**Demo guiada lista con canales simulados.** Las nueve incidencias cuentan con pruebas en el alcance acordado. El piloto con proveedores e inventario operativo queda en espera. Faltan comprobantes de entrega externa y conciliación con el inventario de una obra. Las mediciones de Chromium permiten comparar versiones y detectar regresiones. No miden el tiempo que tarda una persona en tomar una decisión.

## Alcance y resultados

| Tarea | Resultado | Evidencia |
|---|---|---|
| T0 · Reproducciones | Revisadas las nueve incidencias sin tocar inventario operativo ni contactar a proveedores. | [Matriz por rol, ruta y fallo](../8b47aef/baseline.md#reproducción-de-las-nueve-incidencias) |
| T1 · Abastecimiento | Simulación desde Obras en **255 ms**. El administrador carga el CSV de Cordillera y ve 20 WC requeridos, 5 disponibles, 15 faltantes, OC-412 y Sanitarios del Pacífico S.A. Se rechazaron con 400 los CSV vacío, sin filas y con 30 de febrero en fila 2. | [Prueba de navegador](../../../erp-browser.mjs) y [archivo semanal](../../../../datasets/planificacion-semanal-cordillera.csv) |
| F03 · Voz | Único intento anterior al despliegue. Twilio informó `completed`. El destinatario confirmó una conversación en ambos sentidos. Solo se conservó texto del asistente. No se repitió la llamada. | [Cronología y límites](../8b47aef/baseline.md#llamada-única-de-producción) |
| F07 · WhatsApp y correo | **Prueba externa omitida por indicación del usuario.** Se verificaron vinculación pendiente, fallos, recuperación y paso de WhatsApp a correo con respuesta simulada. La gestión quedó asociada a la OC y al contacto sin alterar la orden. | [Estados del canal](../../../communications-browser.mjs) y [seguimiento de F06](../../../preproduction.mjs) |
| F09 · Móvil | Simulación en Chromium con entrada táctil. Los campos de material y cantidad pasaron de 36 a 44 px de alto. El texto de ayuda muestra el nombre completo del material seleccionado. | [Pruebas a tres anchos](../../../field-mobile.mjs) y [formulario](../../../../front/src/components/ProjectEditor.tsx) |
| T2 · Regresión y migraciones | Pruebas, tipos y compilación correctos. Actualización 0008 a 0012 verificada dos veces con datos anonimizados. | [Ensayo en PostgreSQL 18](../../../anonymous-upgrade.sh) |
| T2 · Jornada integrada | Preproducción local con datos nuevos. Cinco perfiles, 41 solicitudes HTTP, una suscripción SSE y 11 folios encadenados. | [Entorno desechable](../../../preproduction.sh) y [aserciones](../../../preproduction.mjs) |
| T2 · Salida | La demostración puede seguir los recorridos documentados con canales simulados. HU-01 y HU-03 conservan alcance parcial en producción. | [Seis historias y valoración](../8b47aef/README.md) |

## Flujo integrado de preproducción

Docker Compose creó redes internas y bases nuevas para este recorrido. La sesión duró 781 ms sin el arranque de los servicios. El modelo y los transportes de comunicaciones usaron simuladores.

1. Administración consultó el ERP y publicó la semana sin envío automático. Jefatura pidió dos WC. Bodega recibió tres y entregó dos. Sobre cinco iniciales quedaron seis en el registro local y cinco en el ERP de lectura. El reintento devolvió el mismo comprobante.
2. La partida B-S2 del Lookahead requirió seis WC y faltó uno. Administración vio el cambio de modalidad de Jefatura, el autor y la versión 2. La línea base y la versión vigente de la Gantt permanecieron idénticas tras las dos cargas y el cambio de modalidad.
3. Prevención publicó desde una restricción de seguridad. Administración recibió HSE-001 por SSE en 16 ms, acusó y resolvió. Prevención comprobó el cierre. En la regresión de navegador aparte, la alerta apareció en 44 ms.
4. La consulta estructurada respondió en 15 ms por HTTP. Separó los dos frentes, informó seis bloqueos y citó B-S2. El seguimiento simulado de OC-412 terminó con una respuesta registrada.
5. Litoral vio solo PTO-01. El listado de solicitudes de Andes, la consulta de su ERP y el intento de acusar su alerta devolvieron 404. Los listados de planes, alertas y gestiones quedaron vacíos. Se comprobó que los once folios fueran únicos y que cada uno apuntara al anterior.

## Emulación de terreno

La prueba verifica la acción principal sin desplazamiento inicial, zonas de al menos 44 × 44 px, etiquetas y ausencia de desborde de página a 320, 390 y 768 px de ancho. Al escribir se reduce la altura útil a 400 px y se verifican el foco y el acceso al botón. El usuario solicitó sustituir las pruebas humanas por simulaciones. Las capturas corresponden a 390 × 844 con perfiles ficticios.

| Perfil | Inicio | Acción | Resultado |
|---|---|---|---|
| Jefatura | [Obras](jefe-home.png) | [Ver bloqueos](jefe-action.png) | Actualizó el tablero, abrió Semana 2 y encontró B-S2 con un WC pendiente. |
| Bodega | [Obras](bodega-home.png) | [Recibir material](bodega-action.png) | Seleccionó SAN-WC-01 y registró la entrada en la base desechable. |
| Prevención | [Obras](prevencion-home.png) | [Reportar urgencia](prevencion-action.png) | Publicó, acusó y cerró el simulacro con motivo. |

Los avisos de fallo de WhatsApp visibles en el tablero proceden de las pruebas de canal que comparten esa base desechable.

## Reproducción técnica

[Guía de comandos](../../../README.md) · Node 22.24.0, Docker Compose y Chromium. Todos los comandos finales terminaron con código 0.

| Prueba | Resultado |
|---|---|
| Backend, frontend y ERP | 181/181, 13/13 y 5/5. Verificación de tipos de backend y frontend, compilación web correcta. |
| `qa/d03-upgrade.sh` y variante `FROM_MAIN=1` | Migraciones, segundo arranque y protecciones de producción correctos. |
| `qa/dispatch-upgrade.sh` y variante `FROM_0008=1` | Conservación de órdenes desde 0007 y 0008 con datos sintéticos. |
| `qa/anonymous-upgrade.sh` | Se verificaron las sumas de las ocho migraciones originales y las doce finales. Recuentos iguales para diez tablas. Se compararon también las filas de existencias, órdenes, planes y tareas en ambos pases. |
| `qa/regression.sh` | 160/160 controles HTTP, 49/49 de automatizaciones y 12 suites de navegador. Incluye reinicio de API, permisos, ámbitos, comunicaciones y registro de accesos. |
| `qa/preproduction.sh` | Recorrido completo aprobado en una instalación independiente. |

La prueba de migración restauró un respaldo privado de 0008 en PostgreSQL 18 sin red externa. La [proyección anonimizada](../../../anonymize-0008.sql) conservó 2 constructoras, 8 usuarios inactivos, 3 obras, 8 membresías, 7 asignaciones de obra, 2 materiales, 2 registros de stock, 1 OC, 2 versiones de plan y 5 tareas. Se descartó la primera base antes de aplicar las migraciones. El respaldo y los registros privados quedan fuera de Git.

La regresión se repitió desde `git archive cccbdc3` con las dependencias de backend instaladas en el equipo y Playwright. La ejecución completa terminó con este mensaje.

```text
HTTP, database, browser, communications and access log checks passed
```

**Producción y rama.** A las 19:16 UTC los tres despliegues de [Railway](../8b47aef/verificacion.md#servicios-de-producción) figuraban en `SUCCESS` con los identificadores de `8b47aef`. La corrección móvil de esta rama se verificó localmente. Esta fase no incluyó otro despliegue ni escrituras de inventario en producción.
