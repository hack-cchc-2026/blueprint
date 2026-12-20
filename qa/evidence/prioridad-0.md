# QA de prioridad 0

Se probó la integración con `main` sobre `854e8fc` en entornos desechables. Los servicios de WhatsApp, voz, correo, modelos y ERP usaron simuladores o implementaciones de QA. La revisión cubre los [estados y permisos del flujo de obra](../../docs/seguimiento-de-obra.md).

## Resultados

| Prueba | Resultado observado |
| --- | --- |
| Pruebas de paquetes | 245 de backend, 76 de frontend y 5 del ERP aprobadas. Sin pruebas omitidas. |
| Secuencia de commits | Se probaron por separado las correcciones de reimportación y del asistente sobre los cambios de planificación publicados. |
| Compilación y validación | TypeScript de API, worker, paquetes compartidos y web aprobado. Build web aprobado con advertencia de tamaño de algunos paquetes. Prisma validó el esquema. |
| Actualización de bases | Los dos modos de [D03](../d03-upgrade.sh) y los ensayos desde 0007 y 0008 de [despacho](../dispatch-upgrade.sh) pasaron. Se verificó restauración sintética, segundo despliegue y preservación de saldos. También se aplicaron 0013 y 0014 en una base que ya tenía 0015. El faltante histórico conservó su saldo y su atraso quedó pendiente de validar. |
| [Regresión completa](../regression.sh) | 160 comprobaciones HTTP iniciales y 49 de automatizaciones aprobadas. Pasaron los módulos de dominio y los 14 recorridos de Chromium, incluidos los perfiles móviles, ubicaciones de edificios, permisos y recuperación ante errores. |
| [Historial](../history-restart.mjs) | Se recuperaron 32 cargas y 52 llamadas tras reiniciar. Dos réplicas conservaron ambas acciones. Repetir una aprobación con la misma clave dejó un aviso único que generó una llamada simulada. |
| [Ensayo local de preproducción](../preproduction.sh) | 44 peticiones HTTP y 13 folios encadenados. Se comprobó la secuencia de acuse, bloqueo, resolución y liberación, además de aislamiento entre empresas. |
| [Reimportación semanal](../weekly.mjs) | Se conservaron el descarte y la gestión autorizada al corregir el atraso. En [la prueba con el ERP](../erp.mjs), agregar la columna SKU a una fila identificada por nombre mantuvo una sola traba y se cerró al completar el saldo. |

## Comprobaciones de producto

- [Abastecimiento](../lifecycle.mjs). La obra requiere 20 unidades y dispone de 5. Autorizar mantiene $3.600.000 de exposición. Al recibir 6, faltan 9 y se conserva la exposición. Al ingresar otras 9, el saldo de la OC y el atraso por material llegan a cero. La tarea se cierra tras aportar evidencia y verificarla. Se probaron guías duplicadas, cantidades excesivas y un ingreso que se reparte entre dos partidas.
- [Planificación, reglas y asistente](../finance-parity.mjs). Una traba sin plazo o sin partida no activa un umbral monetario por días supuestos. El cálculo conserva el costo publicado y descuenta holguras. El asistente reflejó las dos recepciones sin subir de nuevo el archivo.
- [Seguridad](../hse-gates.mjs) y [seguimiento](../hse-follow-up.mjs). Dos urgencias en la misma partida mantienen el bloqueo hasta la última resolución autorizada. La denegación conserva actor y folio. El acuse y la llegada del material por sí solos no permiten liberar el frente. Cambiar el nombre por el SKU en el archivo tampoco permite reasignar la partida bloqueada. El asistente muestra el impacto calculado y enlaza al detalle de la traba bloqueada.
- [Pantalla de seguimiento](../d04.mjs). Se registraron estimación, compromiso, cumplimiento y verificación. Se comprobó la persistencia al recargar y la disposición en cinco anchos entre 320 y 1366 píxeles.

Las [instrucciones de reproducción](../README.md) describen los comandos y el aislamiento. La prueba no mide entrega real a proveedores, calidad de conversación con modelos comerciales ni conciliación documental en una cuenta ERP de cliente.
