# Destrabito, asistente de obra

Entra a tu constructora y pulsa el búho de casco blanco, abajo a la derecha. Arrástralo y suéltalo para acercarlo a la esquina más próxima. Con un movimiento rápido puedes lanzarlo hacia otra esquina. También puedes enfocarlo con el teclado y usar las cuatro flechas. Con **Esc** puedes minimizar el panel y conservar la conversación.

Escribe una instrucción o usa el micrófono si tu navegador admite dictado. El dictado deja un borrador que puedes corregir antes de enviarlo. **Enter** envía y **Mayús + Enter** inserta un salto de línea.

## Prueba una tarea

Pide una acción por mensaje. Sustituye los códigos de ejemplo por los de tu constructora.

1. «Lista mis obras».
2. «Selecciona la obra CORD-01». También puedes elegirla en la parte superior del asistente.
3. «Muestra los edificios».
4. «Agrega el edificio Torre A de 8 pisos código ED-A».
5. Revisa la obra, el código y los pisos. Puedes escribir una corrección, pulsar **Cancelar** o pulsar **Confirmar** si tienes permiso y quieres guardar el cambio.

| Área | Instrucción de ejemplo |
| --- | --- |
| Navegación | Abre planificación |
| Bodega y compras | Muestra las órdenes de compra de CORD-01 |
| Planificación | Muestra el plan Lookahead de la semana 21 |
| Decisiones | Simula traba L-03 por $160.000 para recuperar 2 días |
| Seguridad | Lista las alertas de seguridad |
| Equipo | Lista usuarios |
| Contactos y comunicaciones | Lista contactos |
| Automatizaciones | Lista automatizaciones |

## Permisos y confirmación

El asistente usa tu sesión y las mismas API de la aplicación. Si hay varias coincidencias, especifica el código, folio o nombre exacto. Si cambian tus permisos, actualiza la página y vuelve a pedir la acción.

Las consultas se muestran directamente. Para aplicar cambios, enviar mensajes o iniciar llamadas, revisa el resumen y pulsa **Confirmar**. La confirmación vence a los cinco minutos y se usa una sola vez. Escribir «sí» no ejecuta la acción. En comunicaciones, comprueba el destinatario y si el canal es real o simulado.

Selecciona tú los archivos de planificación de hasta 5 MB. El plan Lookahead admite CSV o XLSX y la carga semanal también admite XLS. El emparejamiento de WhatsApp por QR requiere el teléfono. Usa el campo privado de confirmación para contraseñas y llaves de voz. Evita incluirlas en mensajes o dictarlas.

Para revisar una semana sin guardarla, adjunta el archivo y pide «Revisa el plan semanal sin publicar». Si deseas publicarla con avisos, debes solicitarlos expresamente y revisar los destinatarios. Las tareas admiten compromisos con fecha, cumplimiento y verificación. Incluye el respaldo en tu mensaje y comprueba la obra y la partida antes de confirmar. [Ver el flujo de obra](seguimiento-de-obra.md).

## Contexto y configuración

La conversación del panel se mantiene en memoria. **Nueva conversación** la borra junto con cualquier propuesta pendiente. Cerrar sesión también limpia el panel. Las operaciones realizadas conservan el registro habitual de la aplicación.

Para interpretar instrucciones libres, la API usa la conexión configurada con `OPENAI_API_KEY` y, opcionalmente, `OPENAI_MODEL` y `OPENAI_BASE_URL`. El intérprete recibe la instrucción, hasta cuatro mensajes anteriores del usuario, la sección y dos indicadores de obra seleccionada y archivo adjunto. Las consultas de análisis usan por separado los datos de obra autorizados de `/ai/ask`. Sin conexión al modelo siguen disponibles órdenes directas como «Lista mis obras», «Abre planificación» y «Lista contactos».

## Mantenimiento

El catálogo se genera a partir de las herramientas y validadores en `front/src/assistant`. Al modificar una herramienta, ejecuta `cd front && node scripts/assistant-catalog.mjs` desde la raíz y revisa `back/api/src/ai/assistant-catalog.json`. El intérprete propone una operación del catálogo. El cliente valida sus parámetros y la API de cada operación vuelve a comprobar los permisos.

Ejecuta `npm test` en `front` y en `back`. La prueba de navegador `qa/assistant-browser.mjs` usa el modelo simulado de QA y crea una obra de ensayo. Ejecútala únicamente con la base de datos desechable de QA.
