# Registro de verificación · 19 de diciembre de 2026

## Servicios de producción

Rama local `codex/fix-plan-produccion`, código `8b47aef258c79e50aff0341ff6c1388b7848690f`. Se crearon contextos Docker independientes de esa revisión Git y se compilaron los tres antes del envío por Railway CLI. Cada contexto usó el nombre Dockerfile que ya tenía configurado su servicio. No se cambió la rama remota.

| Servicio | Despliegue | Resultado |
|---|---|---|
| API | [cc4addbd-ed7f-436b-9728-6037cedd4912](https://railway.com/project/16163519-2ab2-4330-a5d6-9008428c476e/service/b9ecf723-eb20-448a-9058-ebe84c3b4f98?environmentId=c17f01ec-94c2-4c94-9367-506339ca229c&id=cc4addbd-ed7f-436b-9728-6037cedd4912) | SUCCESS, GET /api/v1/health 200 |
| worker-wa | [9897c3f7-48fd-445f-aa13-03e61b2e07d7](https://railway.com/project/16163519-2ab2-4330-a5d6-9008428c476e/service/33f07392-e146-4b18-a958-9200237c808c?environmentId=c17f01ec-94c2-4c94-9367-506339ca229c&id=9897c3f7-48fd-445f-aa13-03e61b2e07d7) | SUCCESS, WhatsApp real QR_READY |
| web | [a103fd00-7129-496d-959c-6ca98021aa0b](https://railway.com/project/16163519-2ab2-4330-a5d6-9008428c476e/service/5c4a99af-6ebc-4580-9b22-1af398801c2e?environmentId=c17f01ec-94c2-4c94-9367-506339ca229c&id=a103fd00-7129-496d-959c-6ca98021aa0b) | SUCCESS, index-D4OJov1_.js en ambos dominios |

[Principal](https://dextraba.cl/api/v1/health) y [respaldo](https://web-production-fa261c3e.up.railway.app/api/v1/health) respondieron con estado ok y demo activa. La web usa /api/v1 y el proxy apunta a la API del proyecto. El ERP mantuvo la revisión 68ff8b8e-69a3-4a30-8f73-61f9b8b6b4d0.

### Resguardo y continuidad

Se hizo una copia privada antes de aplicar cambios. PostgreSQL 18 restauró los ocho registros de migración y la orden existente en un contenedor desechable sin red externa. La actualización se probó dos veces con resultado idéntico, sin migraciones pendientes ni registros duplicados. El ensayo aislado con datos ficticios verificó también la actualización desde 0008. El plan real y las plantillas se copiaron desde el servicio anterior, comprobando igualdad de los documentos JSON. La imagen nueva también admite importar el archivo de un volumen al iniciar sin sobrescribir registros existentes.

Se verificó la retirada de la clave SSH temporal. La configuración de voz de demo limita el destino y requiere llave privada de un uso. GET /voice/status respondió 200 con configured y openaiConfigured verdaderos, modo real y canCall falso sin llave. La consola y Llamadas comunican la misma restricción. La llamada de las 18:11 UTC fue anterior al despliegue final. No se inició una segunda llamada.

En caso de reversión seguir la [guía de operación](../../../README.md#actualización-desde-la-revisión-0008). Evitar ejecutar el arranque antiguo que podía reiniciar la base al fallar una migración. El respaldo previo no contiene el simulacro HSE ni las actualizaciones posteriores del plan. Preservar primero la bitácora y los comprobantes nuevos.

## Pruebas en producción

De 18:56 a 19:02 UTC, en sesiones separadas de los cinco perfiles demo.

- **HU-01.** POST /erp/preview 200 usando el CSV semanal sin publicar una versión. WC-401 en Edificio Norte, piso 4. GET de despachos internos 200 y bandeja vacía. El formulario se abrió sin confirmar un movimiento.
- **HU-02.** GET de planes 200. Jefatura modificó B-S2 a «Por la casa» y restituyó «Subcontratista» con dos PATCH 200. Ambas sesiones vieron v2 y v3 tras recargar. Un CSV con 2026-02-30 devolvió 400 en fila 2 sin sustituir v3. La acción VERIFY_ERP devolvió 201 y guardó v4. Se conservan las 13 restricciones originales. El ERP confirmó 5 de 6 y saldo de OC 15. La actualización no contactó al proveedor.
- **HU-03.** Con teléfono abc y correo de prueba, Guardar conservó el borrador y produjo cero POST. La simulación devolvió 201 y no envió mensajes. GET de WhatsApp y de voz 200. No se capturaron QR, transcripciones ni llaves.
- **HU-04.** Dos sesiones de navegador. El texto indicaba explícitamente simulacro sin incidente. Desde el clic de publicación en Prevención hasta la tarjeta visible en Administración transcurrieron 1.815 ms. POST de publicación, acuse y resolución devolvieron 201. Quedó un único folio HSE-001 resuelto, comprobado también en la vista de Prevención.
- **HU-05.** Las 15 solicitudes devolvieron 201. Se midió desde Consultar ahora hasta leer el texto en pantalla. Las tres preguntas se intercalaron en cinco rondas. El motor estructurado usa datos de obra. Estos tiempos no miden la latencia de un modelo generativo para preguntas abiertas.
- **HU-06.** La sesión Litoral mostró solo PTO-01. El enlace de Cordillera indicó Obra no disponible. La consulta de cartera devolvió 201 sin Andes, Cordillera ni OC-412. No se encontró información cruzada en los listados revisados. El 404 de ERP corresponde al control previo. La regresión aislada también probó accesos directos y escrituras denegadas.

| Pregunta | Cinco tiempos visibles en producción, ms | Cinco tiempos locales, ms |
|---|---|---|
| ¿Qué obras activas tenemos y cuál es su situación actual? | 644, 427, 431, 471, 476 | 44, 45, 45, 48, 45 |
| ¿Qué problemas de abastecimiento o bloqueos críticos hay en Conjunto Cordillera? | 495, 447, 479, 507, 466 | 47, 46, 47, 46, 48 |
| ¿Qué acciones prioritarias debería tomar hoy para destrabar la obra? | 460, 507, 441, 607, 479 | 43, 47, 48, 45, 51 |

Las capturas con prefijo final corresponden a la nueva publicación. Las de prefijo produccion pertenecen al control anterior. Las capturas móviles sin prefijo corresponden al ensayo local.

## Regresión automatizada

Node 22.24.0, Docker y Chromium. Todos los comandos de la tabla finalizaron con código 0.

| Comando | Resultado |
|---|---|
| cd back && npm test && npm run typecheck | 181 de 181 y tipos correctos |
| cd front && npm test && npm run typecheck && npm run build | 13 de 13, tipos y compilación correctos |
| cd erp && npm test | 5 de 5 |
| sh qa/d03-upgrade.sh | Actualización y arranque correctos |
| FROM_MAIN=1 sh qa/d03-upgrade.sh | Esquema anterior de main verificado |
| sh qa/dispatch-upgrade.sh | Órdenes y claves conservadas desde 0007 |
| FROM_0008=1 sh qa/dispatch-upgrade.sh | Respaldo y restauración sintéticos, 12 migraciones, órdenes y saldos preservados |
| sh qa/regression.sh | 160 de 160 controles HTTP, 49 de automatizaciones y 12 suites de navegador, además de base y canales |

La última ejecución terminó con `HTTP, database, browser, communications and access log checks passed`. Se comprobó el reinicio de la API, HSE en 43 ms, el stock final de 6 tras recibir 3 y entregar 2 sobre 5, reintentos, permisos, reservas, caída del ERP, filtros, cambio de cuenta y citas a la semana y al checklist. La plantilla tenía 13 restricciones y se añadió una manual de seguridad en la base desechable para reproducir 0/14 con 6 bloqueos.

| Perfil | Pantalla inicial local | Acción local |
|---|---|---|
| Jefatura | [Inicio](jefe-home.png) | [Ver bloqueos](jefe-action.png) |
| Bodega | [Inicio](bodega-home.png) | [Recibir](bodega-action.png) |
| Prevención | [Inicio](prevencion-home.png) | [Reportar](prevencion-action.png) |
