# Piloto privado de obra

El ensayo está en **Automatizaciones → Demo en vivo** de la web de Dextraba (`/automatizaciones?demo=obra`). El servicio de `Dockerfile.pilot` mantiene la API y el trabajador de WhatsApp en una réplica. Su ruta raíz devuelve 404. La interfaz de operador está implementada en React en `front/src/components/LiveDemo.tsx`.

Configurar `PILOT_UPSTREAM` en el servicio web con el origen HTTPS de la API del ensayo, sin barra final. El proxy solo admite las siete rutas privadas bajo `/demo-obra/`. El navegador omite las cookies y envía la llave con el encabezado de autorización. Sin configurar el origen, el proxy local queda desconectado del ensayo real. Nunca incorporar la llave a la compilación de la web.

## Puesta en marcha

- Establecer `NODE_ENV=production`, `AUTO_SEED_DEMO=false`, `SUPPLY_PILOT=true`, transportes de WhatsApp y voz en `real` y correo en `sim`. Configurar el origen HTTPS en `PUBLIC_BASE_URL`, la línea Twilio con sus credenciales y firma, OpenAI, las claves JWT y el puerto HTTP.
- Definir `WA_DEFAULT_TENANT_SLUG` y `VOICE_DEFAULT_TENANT_SLUG` como `piloto-obra`, un `WA_CLIENT_ID` exclusivo, `WA_PROJECT_CODE` y `SUPPLY_ISOLATE_RUN=true` y un UUID inicial en `SUPPLY_PROJECT_ID`. Conservar ese UUID, el identificador de cliente y las claves durante los reinicios.
- Usar las variables de contactos y escenario de `qa/private-supply-setup.cjs`. Definir `SUPPLY_ADMIN_PASSWORD`, `PILOT_OPERATOR_KEY` y `VOICE_TRIAL_KEY` como secretos independientes de 32 bytes aleatorios en hexadecimal. Tanto `SUPPLY_WHATSAPP_SENDER` como `VOICE_ALLOWED_DESTINATION` deben coincidir con `SUPPLY_SUPPLIER_PHONE`. Fijar un corte UTC en `SUPPLY_PILOT_EXPIRES_AT`. La ventana por defecto de la obra dura una hora desde su creación.
- El usuario de PostgreSQL de `DATABASE_URL` requiere permiso de creación de bases si no existe `supply_pilot`. El proceso usa exclusivamente esa base para las migraciones y la operación, y el índice 9 de `REDIS_URL` para las colas. No reutilizar una base ajena. Montar un volumen privado en `/app/.wwebjs_auth` para conservar el perfil de WhatsApp con una sola réplica. Mantener el identificador original del perfil. Al pausar o cerrar la ronda, el dispositivo sigue vinculado y se bloquean los mensajes entrantes y salientes del ensayo. Al reiniciar el ensayo, Chromium sigue abierto y se reemplazan las colas y las ventanas de respuesta. Al desplegar el servicio, Chromium vuelve a abrir el perfil persistente. Para revocar el acceso, usar Dispositivos vinculados en el teléfono. Si WhatsApp invalida la sesión, volver a vincular desde la demo.
- Iniciar sesión como administrador de constructora en Dextraba. Ingresar la llave de operador desde la pestaña o abrir el lanzador local privado que apunta a la web principal con el fragmento `#operador=<llave>`. La web retira el fragmento antes de iniciar el enrutador y conserva la llave en memoria hasta ocultar la demo, cerrar sesión o recargar. No compartir el lanzador, la clave ni el QR. El servicio autentica todas las operaciones. Solo quedan abiertos salud y los webhooks de voz con firma. La sesión de audio usa GPT Live 1.2.
- Vincular el dispositivo correcto, pulsar **Crear empresa y activar seguimiento** una vez y comprobar los eventos. Una discrepancia requiere respuestas de ambos y aviso previo al jefe. Si ambos confirman el faltante, la llamada informativa precede al informe. La llamada nunca autoriza un pedido. No repetir la marcación ante resultado incierto.
- **Finalizar seguimiento** es definitivo para este ensayo. Al vencer la ventana se detiene el trabajador y se desactiva la regla. Comprobar los dispositivos vinculados en el teléfono. El registro queda disponible para imprimir en el panel.

## Repetir el ensayo desde Dextraba

1. En **Automatizaciones → Demo en vivo**, espera a que termine la gestión o usa **Finalizar seguimiento**. El botón **Reiniciar ensayo** aparece cuando se puede preparar otra ronda. Una llamada abierta, un envío pendiente o incierto, una baja de contacto o una alerta de seguridad impiden el reinicio.
2. Confirma **Reiniciar ensayo**. Se prepara una empresa de ensayo con la misma obra, plan, stock inicial y cuatro contactos. Se abre una ventana nueva de una hora y la regla queda desactivada. **Ver ensayo anterior** abre el último informe con actividad en modo lectura. **Volver al ensayo actual** regresa a la nueva ronda.
3. Comprueba el remitente. Dentro del mismo contenedor se reutiliza el perfil de WhatsApp. Si la sesión se perdió o el contenedor se reemplazó, vincula el teléfono con el QR de la pestaña.
4. Solo al confirmar **Activar seguimiento** se habilitan los mensajes y la llamada informativa. Si la ventana termina sin empezar, vuelve a usar **Reiniciar ensayo**.

En el servicio aislado, el UUID inicial identifica la base que guarda la ronda activa y los informes históricos. Se mantienen las variables de Railway. El servidor genera otro UUID por ronda y prepara una base PostgreSQL `supply_pilot_<uuid sin guiones>`, colas de WhatsApp y una reserva de voz propias. La tabla `PilotCurrent` se actualiza junto con `PilotArchive` tras preparar la obra. El servicio vuelve a abrir la ronda vigente al desplegarse. La llave privada permanece en memoria en la pestaña durante el cambio.

La interfaz envía el identificador de `GET /status` en la cabecera `X-Demo-Run` de cada operación POST. `POST /reset` no recibe teléfonos, fechas ni parámetros de la obra. `GET /previous` recupera el último informe archivado sin códigos QR. Una solicitud repetida o procedente de una ronda anterior se rechaza con 409.

## Conversaciones de abastecimiento

El piloto alojado revisa cada segundo si hay respuestas o pasos pendientes. Una respuesta pertinente deja el caso listo para la próxima revisión. La llamada espera a que se confirmen los agradecimientos de terreno y bodega y se libere el caso. Se mantienen los plazos para contestar y la espera de la transcripción final de voz. El tiempo de entrega al teléfono depende de WhatsApp y de la conexión.

Terreno y bodega responden sin copiar un código. El piloto usa reglas en español para reconocer respuestas sobre la consulta pendiente. Ignora conversaciones ajenas y mantiene la pregunta abierta dentro de su plazo. Los avisos críticos de seguridad tienen prioridad.

Cada persona puede recibir hasta dos preguntas de aclaración. Por ejemplo, si en terreno responden «34», el agente pregunta si faltan 34 unidades del material consultado. Solo interpreta un «sí» como confirmación cuando la pregunta anterior propuso una cantidad concreta.

Al terminar, cada participante que respondió recibe un único agradecimiento. Si persiste la duda, se informa que jefatura revisará el caso y queda bloqueada la llamada automática. Una solicitud de detener el contacto interrumpe los mensajes. El acuse de recibo no valida el stock ni autoriza compras.

## Pruebas sin proveedores externos

Desde la raíz, ejecutar `node --test qa/hosted-supply.test.cjs` y `sh qa/rehearse-hosted.sh`. La segunda prueba usa la red interna de QA, una base desechable y dobles de WhatsApp y Twilio. Verifica acceso, concurrencia, creación y activación, respuestas naturales, consulta sin cantidades, aviso y cierre. Los dobles no se incluyen en la imagen de producción.

## Respuestas tardías y línea ocupada

La revisión conserva las preguntas que sigan pendientes dentro de su plazo. Al volver a vincular, el trabajador comprueba la reserva y la ventana en Redis antes de recuperar el último texto directo del contacto pendiente. Nunca reenvía la consulta.

Una llamada que terminó con estado `busy`, sin conversación ni flujo de audio, admite una segunda marcación únicamente mediante la acción autenticada `POST /retry-busy` y con autorización expresa del operador. El sistema verifica el intento original y registra una segunda reserva única. No hay reintento automático ni nuevo aviso al equipo.

Las variantes `QA_LATE_REPLY=true sh qa/rehearse-hosted.sh` y `QA_BUSY_RETRY=true sh qa/rehearse-hosted.sh` reproducen la respuesta de terreno posterior al aviso y dos solicitudes simultáneas de segundo intento en la red aislada de QA.

## Consultar a jefatura tras la llamada

En el piloto alojado, activar `SUPPLY_CHIEF_FOLLOWUP=true` solo para una obra autorizada. Conservar el UUID del caso y el vencimiento. El trabajador de WhatsApp sigue disponible después de consumirse la reserva de voz. Si el dispositivo se desvincula, escanear el QR desde el mismo remitente. El primer aviso continúa siendo informativo. Solo la nueva pregunta abre una ventana de respuesta para jefatura.

Consultar el [flujo de decisión y las acciones permitidas](../docs/seguimiento-de-obra.md#decisión-de-jefatura-después-de-la-llamada). Ejecutar `QA_CHIEF=true sh qa/rehearse-hosted.sh` en la red de simulación para verificar la aclaración de jefatura, el registro de su primera decisión, el agradecimiento y el cierre automático tras una única llamada.


### Ensayo reproducible

`QA_DEMO_REPLIES=true sh qa/rehearse-hosted.sh` reproduce la [secuencia de cuatro participantes](../docs/seguimiento-de-obra.md#demo-en-vivo-con-cuatro-personas) en una red aislada. Ejecuta dos rondas consecutivas y comprueba el cambio de base, la recuperación del informe y el rechazo de solicitudes antiguas. La primera ronda elige la opción 1 y la segunda, la opción 4. Ambas terminan al agradecer la decisión, sin más preguntas, tareas ni borradores. El seguimiento queda desactivado y se puede volver a reiniciar. `qa/live-demo-browser.mjs` comprueba la interfaz en Chromium contra la web de QA con las solicitudes del ensayo interceptadas. Los simuladores quedan fuera de producción.

Las pruebas con `QA_DEMO_REPLIES=true` o `QA_CHIEF=true` usan los intervalos de producción. Miden desde cada respuesta pertinente simulada hasta que el servicio de envío recibe el siguiente mensaje dirigido a esa persona. Fallan si una de esas esperas alcanza cinco segundos. La variante `QA_CHIEF=true` incluye una aclaración de jefatura.

`sh qa/rehearse-worker-rounds.sh` ejecuta el proceso de WhatsApp contra Redis en la red aislada de QA con un teléfono simulado. Comprueba que dos rondas reutilizan un único cliente, que la pausa bloquea envíos, que se rechazan trabajos antiguos y que el proceso termina sin desvincular el teléfono.
