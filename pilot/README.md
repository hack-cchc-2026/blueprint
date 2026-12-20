# Piloto privado de obra

El ensayo está en **Automatizaciones → Demo en vivo** de la web de Dextraba (`/live-demo`). El servicio de `Dockerfile.pilot` mantiene la API y el trabajador de WhatsApp en una réplica. Su ruta raíz devuelve 404. La interfaz de operador está implementada en React en `front/src/components/LiveDemo.tsx`.

Configurar `PILOT_UPSTREAM` en el servicio web con el origen HTTPS de la API del ensayo, sin barra final. El proxy solo admite las siete rutas privadas bajo `/demo-obra/`. El navegador omite las cookies y envía la llave con el encabezado de autorización. Sin configurar el origen, el proxy local queda desconectado del ensayo real. Nunca incorporar la llave a la compilación de la web.

## Puesta en marcha

- Establecer `NODE_ENV=production`, `AUTO_SEED_DEMO=false`, `SUPPLY_PILOT=true`, transportes de WhatsApp y voz en `real` y correo en `sim`. Configurar el origen HTTPS en `PUBLIC_BASE_URL`, la línea Twilio con sus credenciales y firma, OpenAI, las claves JWT y el puerto HTTP.
- Definir `WA_DEFAULT_TENANT_SLUG` y `VOICE_DEFAULT_TENANT_SLUG` como `piloto-obra`, un `WA_CLIENT_ID` exclusivo, `WA_PROJECT_CODE` y `SUPPLY_ISOLATE_RUN=true` y un UUID inicial en `SUPPLY_PROJECT_ID`. Conservar ese UUID, el identificador de cliente y las claves durante los reinicios.
- La demo alojada usa por defecto `SUPPLY_SKIP_FIELD=true`. Configura `SUPPLY_WAREHOUSE_KEEPER_PHONE` para Pancho, `SUPPLY_SITE_CHIEF_PHONE` para Claudio y `SUPPLY_SUPPLIER_PHONE` para Miguel. El arranque ignora el contacto de terreno y habilita el seguimiento de jefatura. La web bloquea el inicio si el servicio no confirma este modo.
- Usar las variables de escenario de `qa/private-supply-setup.cjs`. Definir `SUPPLY_ADMIN_PASSWORD`, `PILOT_OPERATOR_KEY` y `VOICE_TRIAL_KEY` como secretos independientes de 32 bytes aleatorios en hexadecimal. Tanto `SUPPLY_WHATSAPP_SENDER` como `VOICE_ALLOWED_DESTINATION` deben coincidir con `SUPPLY_SUPPLIER_PHONE`. Fijar un corte UTC en `SUPPLY_PILOT_EXPIRES_AT`. La ventana por defecto de la obra dura una hora desde su creación.
- El usuario de PostgreSQL de `DATABASE_URL` requiere permiso de creación de bases si no existe `supply_pilot`. El proceso usa exclusivamente esa base para las migraciones y la operación, y el índice 9 de `REDIS_URL` para las colas. No reutilizar una base ajena. Montar un volumen privado en `/app/.wwebjs_auth` para conservar el perfil de WhatsApp con una sola réplica. Mantener el identificador original del perfil. Al pausar o cerrar la ronda, el dispositivo sigue vinculado y se bloquean los mensajes entrantes y salientes del ensayo. Al reiniciar el ensayo, Chromium sigue abierto y se reemplazan las colas y las ventanas de respuesta. Al desplegar el servicio, Chromium vuelve a abrir el perfil persistente. Para revocar el acceso, usar Dispositivos vinculados en el teléfono. Si WhatsApp invalida la sesión, volver a vincular desde la demo.
- Iniciar sesión como administrador de constructora en Dextraba. Ingresar la llave de operador desde la página o abrir el lanzador local privado que apunta a la web principal con el fragmento `#operador=<llave>`. La web retira el fragmento antes de iniciar el enrutador y conserva la llave en memoria hasta cerrar sesión o recargar. No compartir el lanzador, la clave ni el QR. El servicio autentica todas las operaciones. Solo quedan abiertos salud y los webhooks de voz con firma. La sesión de audio usa GPT Live 1.2.
- Vincular el dispositivo correcto, pulsar **Crear empresa y activar seguimiento** una vez y comprobar los eventos. Si el conteo de Pancho confirma que falta material, el agente consulta disponibilidad y plazos al proveedor por voz. La llamada nunca autoriza un pedido. No repetir la marcación ante resultado incierto.
- **Finalizar seguimiento** es definitivo para este ensayo. Al vencer la ventana se detiene el trabajador y se desactiva la regla. Comprobar los dispositivos vinculados en el teléfono. El registro queda disponible para imprimir en el panel.

## Repetir el ensayo desde Dextraba

1. En **Automatizaciones → Demo en vivo**, espera a que termine la gestión o usa **Finalizar seguimiento**. El botón **Reiniciar ensayo** aparece cuando se puede preparar otra ronda. Una llamada abierta, un envío pendiente o incierto, una baja de contacto o una alerta de seguridad impiden el reinicio.
2. Confirma **Reiniciar ensayo**. Se prepara una empresa de ensayo con la misma obra, plan, stock inicial y los contactos de bodega, jefatura y proveedor. Se abre una ventana nueva de una hora y la regla queda desactivada. Si necesitas una copia del informe, usa **Imprimir informe** al terminar y antes de reiniciar.
3. Comprueba el remitente. Dentro del mismo contenedor se reutiliza el perfil de WhatsApp. Si la sesión se perdió o el contenedor se reemplazó, vincula el teléfono con el QR de la pestaña.
4. Solo al confirmar **Activar seguimiento** se habilitan los mensajes y la llamada informativa. Si la ventana termina sin empezar, vuelve a usar **Reiniciar ensayo**.

En el servicio aislado, el UUID inicial identifica la base que guarda la ronda activa y los informes históricos. Se mantienen las variables de Railway. El servidor genera otro UUID por ronda y prepara una base PostgreSQL `supply_pilot_<uuid sin guiones>`, colas de WhatsApp y una reserva de voz propias. La tabla `PilotCurrent` se actualiza junto con `PilotArchive` tras preparar la obra. El servicio vuelve a abrir la ronda vigente al desplegarse. La llave privada permanece en memoria en la pestaña durante el cambio.

La interfaz envía el identificador de `GET /status` en la cabecera `X-Demo-Run` de cada operación POST. `POST /reset` no recibe teléfonos, fechas ni parámetros de la obra. `GET /previous` recupera el último informe archivado sin códigos QR. Una solicitud repetida o procedente de una ronda anterior se rechaza con 409.

En `/live-demo`, **Planificación de obra** alterna entre los chats y una carta Gantt de tres semanas. La partida destacada usa el plan de la demo. Las demás partidas y sus estados son ficticios y solo se muestran en la web. Antes de preparar la obra se muestra el plan configurado. Una vez creada la ronda, se usan las fechas de su Gantt. La cobertura inicial usa el registro de bodega y se actualiza cuando Pancho informa un conteo comparable. El interruptor solo cambia la vista.

## Conversaciones de abastecimiento

En `/live-demo`, los celulares de Pancho y Claudio muestran por separado el texto completo que el trabajador de WhatsApp confirmó como enviado a cada uno. El servicio `piloto-obra` vincula el registro de salida con el paso de la ronda y verifica la obra y el destinatario. Para envíos anteriores usa el identificador del trabajo si la coincidencia es única. Cuando falta el registro se muestra el estado del paso. Dextraba saluda una vez por destinatario y por ronda. El trabajador comprueba el identificador del paso, el destinatario permitido y el formato del saludo inicial o del mensaje de seguimiento. En rondas anteriores, la vista omite los saludos repetidos y el antiguo aviso de prueba sin alterar el historial guardado. La interfaz de llamada conserva el proveedor y el estado sin mostrar el identificador del modelo.

El tercer celular muestra la llamada con Miguel. El contador comienza al conectarse el audio. La vista consulta el estado cada 800 ms mientras la llamada está activa y la pestaña está visible. La transcripción distingue al agente de Miguel y se actualiza a medida que llegan los fragmentos de voz. Si subes para leer, el texto deja de desplazarse hasta que vuelvas al final. El navegador no reproduce el audio.

El estado privado solo incluye las intervenciones de llamadas salientes vinculadas a los intentos de la ronda y al número del proveedor. El informe archivado al reiniciar conserva el resumen y las respuestas registradas sin añadir la transcripción completa.

Para publicar esta vista, actualiza `piloto-obra` y después `web`. El primero incluye la API y el trabajador del ensayo. Las animaciones siguen los nuevos envíos, respuestas y llamadas. Al abrir una ronda en curso, el historial aparece sin animación y una llamada activa mantiene su indicador.

El piloto revisa cada segundo si hay respuestas o pasos pendientes. Solo acepta mensajes directos de Pancho o Claudio vinculados a una pregunta abierta para ese contacto. Puede pedir hasta dos aclaraciones. Las alertas de seguridad y las solicitudes de baja detienen el seguimiento automático.

Si el conteo es comparable y queda material por cubrir, el agente espera la confirmación del envío del agradecimiento antes de llamar al proveedor. La demo omite la alerta de abastecimiento a Claudio, incluso si el conteo difiere del registro. Un conteo suficiente o una duda sin resolver cierran la ronda sin llamar. Tras la consulta de voz con respuesta, el agente muestra a Claudio el plazo estimado y el faltante calculado según el plan semanal y el conteo físico. Registra su decisión y confirma el cierre por WhatsApp. No se modifica el stock ni se emiten pedidos.

## Pruebas sin proveedores externos

Desde la raíz, ejecutar `node --test qa/hosted-supply.test.cjs` y `QA_SKIP_FIELD=true sh qa/rehearse-hosted.sh`. La segunda prueba usa la red interna de QA, una base desechable y dobles de WhatsApp y Twilio. Verifica acceso, concurrencia, creación y activación, respuestas naturales, envíos exclusivos a Pancho y Claudio, consulta sin cantidades, cierre tras la decisión de Claudio y una segunda ronda con stock suficiente. Añadir `QA_BUSY_RETRY=true` para probar el reintento manual sin repetir mensajes. Los dobles no se incluyen en la imagen de producción.

## Respuestas tardías y línea ocupada

La revisión conserva las preguntas que sigan pendientes dentro de su plazo. Al volver a vincular, el trabajador comprueba la reserva y la ventana en Redis antes de recuperar el último texto directo del contacto pendiente. Nunca reenvía la consulta.

Una llamada que terminó con estado `busy`, sin conversación ni flujo de audio, admite una segunda marcación únicamente mediante la acción autenticada `POST /retry-busy` y con autorización expresa del operador. El sistema verifica el intento original y registra una segunda reserva única. No hay reintento automático ni nuevo aviso al equipo.

Las variantes `QA_LATE_REPLY=true sh qa/rehearse-hosted.sh` y `QA_BUSY_RETRY=true sh qa/rehearse-hosted.sh` reproducen la respuesta de terreno posterior al aviso y dos solicitudes simultáneas de segundo intento en la red aislada de QA.

## Pruebas del flujo anterior

Las pruebas históricas con terreno establecen explícitamente `SUPPLY_SKIP_FIELD=false` en su entorno aislado.

Consultar el [flujo de decisión y las acciones permitidas](../docs/seguimiento-de-obra.md#decisión-de-jefatura-después-de-la-llamada). Ejecutar `QA_CHIEF=true sh qa/rehearse-hosted.sh` en la red de simulación para verificar la aclaración de jefatura, el registro de su primera decisión, el agradecimiento y el cierre automático tras una única llamada.


### Ensayo reproducible

`QA_DEMO_REPLIES=true sh qa/rehearse-hosted.sh` reproduce la secuencia anterior de cuatro participantes en una red aislada. Ejecuta dos rondas consecutivas y comprueba el cambio de base, la recuperación del informe y el rechazo de solicitudes antiguas. La primera ronda elige la opción 1 y la segunda, la opción 4. Ambas terminan al agradecer la decisión, sin más preguntas, tareas ni borradores. El seguimiento queda desactivado y se puede volver a reiniciar. `qa/live-demo-browser.mjs` comprueba la interfaz en Chromium contra la web de QA con las solicitudes del ensayo interceptadas. Los simuladores quedan fuera de producción.

Las pruebas con `QA_DEMO_REPLIES=true` o `QA_CHIEF=true` usan los intervalos de producción. Miden desde cada respuesta pertinente simulada hasta que el servicio de envío recibe el siguiente mensaje dirigido a esa persona. Fallan si una de esas esperas alcanza cinco segundos. La variante `QA_CHIEF=true` incluye una aclaración de jefatura.

`sh qa/rehearse-worker-rounds.sh` ejecuta el proceso de WhatsApp contra Redis en la red aislada de QA con un teléfono simulado. Comprueba que dos rondas reutilizan un único cliente, que la pausa bloquea envíos, que se rechazan trabajos antiguos y que el proceso termina sin desvincular el teléfono.
