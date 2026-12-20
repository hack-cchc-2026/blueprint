# Ensayo privado de abastecimiento

Para preparar la constructora completa y coordinar a los participantes, sigue el [recorrido desde el alta hasta el cierre](empresa-y-ensayo.md). Esta guía cubre la infraestructura de una sola prueba.

La imagen de PostgreSQL 16 incluye pgvector para las migraciones compartidas. La indexación, sincronización y consulta de memoria vectorial se desactivan en el piloto privado.

La copia se sirve en [127.0.0.1:55341](http://127.0.0.1:55341). Usa PostgreSQL, Redis y una API separados. Cada obra tiene su presupuesto, edificio, equipo, bodega, orden, Gantt, partida semanal y seis reglas pausadas. La configuración inicial incluye Alerce y Roble. Solo la obra seleccionada recibe los cuatro teléfonos privados.

## Preparar una copia nueva

Se necesita Docker Compose y Node con `util.parseEnv`, además de las dependencias instaladas en `back`. Ejecuta los comandos desde la raíz del repositorio. La primera inicialización genera claves locales de administración y base de datos. Una segunda inicialización conserva la configuración y se detiene.

```sh
umask 077
piloto_compose() { docker compose --env-file /dev/null -f qa/private-supply.compose.yaml "$@"; }
node qa/private-supply-init.cjs init
```

En `.dev-data/piloto-obra/contacts.env` completa los cuatro móviles chilenos en formato `+569XXXXXXXX`, el slug y el ID de cliente de WhatsApp. El emisor de este ensayo es el proveedor. Los otros tres roles usan WhatsApp. Define `WA_PROJECT_CODE` con el código de la obra a probar. En `setup.env` ajusta la cartera y la regla antes de importar.

```dotenv
SUPPLY_PROJECTS_JSON='[{"code":"OBRA-01","name":"Edificio Alerce","required":42,"stock":8},{"code":"OBRA-02","name":"Edificio Roble","required":20,"stock":5}]'
SUPPLY_RULE=A1
```

Los códigos deben ser únicos. Cada obra hereda la partida, el material y el horario de [la preparación](../qa/private-supply-setup.cjs). Si se omiten las cantidades se usan `SUPPLY_REQUIRED` y `SUPPLY_STOCK`. La regla A1 consulta faltantes semanales y A2 consulta órdenes atrasadas o sin despacho. Ambas deben detectar el mismo faltante de prueba. A3 a A6 quedan disponibles para inspección y simulación. La autorización de 59 minutos empieza al ejecutar `scope` y vincula la obra, el ID de la regla y la traba. El horario de trabajo usa la hora de Santiago.

La inicialización genera una clave distinta para cada cuenta web de la obra elegida. Además de la cuenta administradora, los correos se forman con el cargo en minúsculas seguido de `@piloto.example.test`. Los cargos son `FIELD_WORKER`, `WAREHOUSE_KEEPER`, `SITE_CHIEF`, `PROCUREMENT`, `HSE_OFFICER` y `AUDITOR_ITO`. Por ejemplo, `procurement@piloto.example.test` usa `SUPPLY_PROCUREMENT_PASSWORD` en `setup.env`. Entrega a cada participante solo su credencial. El suplente de terreno no tiene teléfono y las reglas fijan al titular por ID.

Guarda `TWILIO_AUTH_TOKEN` de la cuenta titular de la línea en `.dev-data/piloto-obra/.env`. El resto de las variables de Twilio y OpenAI se leen del `.env` local del proyecto al configurar los canales reales. No publiques estos archivos ni la salida de `docker compose config`.

```sh
piloto_compose up --build -d --wait web
piloto_compose build setup worker
piloto_compose run --no-deps --rm -T setup < qa/private-supply-setup.cjs | node qa/private-supply-init.cjs scope
piloto_compose up -d --wait api
piloto_compose restart web
node qa/private-supply-control.cjs preview
```

El importador exige una base vacía llamada `supply_pilot`, la migración 0016 y transportes simulados. La vista previa comprueba la orden, el saldo, la traba y los cuatro destinos. Si hay una instalación anterior sin identificador de regla, conserva sus registros y usa solo `status` o `pause`. Para otra prueba autorizada usa una copia nueva y un nombre de proyecto Compose independiente con `-p` en todos los comandos. Verifica que el puerto esté disponible.

## Verificar la voz antes de activar

La vista previa debe indicar `voiceModel` igual a `gpt-live-1.2`. El control impide iniciar el ensayo si la API usa otro modelo. El contador `attemptsInMode` muestra solo los intentos del modo activo. Cuando se vuelve a simulación, la reserva real se mantiene en la base.

El túnel de Cloudflare es temporal y solo da acceso al proxy de voz. El proxy admite los dos POST de Twilio ligados a un identificador de llamada y la conexión de audio. La API verifica las firmas. La primera prueba usa una clave aleatoria, ningún identificador de cuenta y ninguna llamada. Espera a que el túnel indique que se conectó antes de leer el registro. Si el túnel se reinicia, actualiza el origen y verifica de nuevo.

```sh
piloto_compose up -d gateway tunnel
piloto_compose logs --no-log-prefix tunnel > .dev-data/piloto-obra/tunnel.log
node qa/private-supply-voice.cjs prepare-probe
piloto_compose up -d --wait api
piloto_compose restart web
node qa/private-supply-voice.cjs probe
```

Con el token de la cuenta y la autorización vigentes, `configure-real` valida la línea en Twilio y prepara una llave de llamada de un solo uso. Ejecuta cada paso solo si el anterior terminó correctamente. Mantén el mismo archivo de configuración y la misma base ante cualquier error.

```sh
node qa/private-supply-voice.cjs configure-real
piloto_compose up -d --wait api
piloto_compose restart web
node qa/private-supply-voice.cjs probe
```

## Conectar WhatsApp y seguir el caso

El perfil de WhatsApp requiere uso exclusivo. Si estás reutilizando la sesión local autorizada, anota el volumen montado en `/app/.wwebjs_auth` y el estado inicial del worker. Detén el worker anterior durante la prueba. Evita copiar el perfil. Exporta `PILOT_WA_VOLUME` con el nombre de ese volumen e inicia el worker privado. La API, el worker y el usuario de administración deben pertenecer a la misma constructora. Comprueba que el emisor coincide, los dos transportes están en modo real, la voz está lista y no hay intentos anteriores.

```sh
piloto_compose up -d worker
node qa/private-supply-control.cjs preview
```

**Los próximos pasos sí pueden contactar a personas.** Solo dentro de la franja acordada, `node qa/private-supply-control.cjs activate` activa la consulta de terreno y bodega. Cada persona responde en el mismo chat con texto libre. Dextraba vincula el mensaje con la única pregunta abierta para el remitente, la obra y la hora de recepción. Si hay varias preguntas posibles, no elige una por inferencia. Terreno confirma el material y la cantidad o informa que la necesidad cambió. Bodega confirma la cantidad disponible o informa diferencias.

Consulta `node qa/private-supply-control.cjs status` para una lectura o `node qa/private-supply-control.cjs watch` para ver los cambios sin exponer mensajes ni transcripciones. Con ambas confirmaciones, saldo vigente y `trialReady` en verdadero, `node qa/private-supply-control.cjs trial-call` pide una única llamada al proveedor, de hasta tres minutos. Si hay un error o no llega el acuse, revisa el historial sin volver a marcar. El agente comunica el resultado o el motivo de revisión a jefatura. Una promesa de entrega no cambia las existencias. Consulta [el procedimiento de recepción y cierre](seguimiento-de-obra.md).

Si terreno y bodega discrepan, jefatura recibe el motivo de revisión. En el piloto, con las dos respuestas registradas y el aviso confirmado, la misma persona administradora puede autorizar una consulta informativa con `node qa/private-supply-control.cjs availability`. Esa acción prepara una misión para preguntar únicamente por disponibilidad y plazos. No determina ni solicita cantidades. Solo `trial-call` inicia la llamada y usa la misma reserva de un solo intento. El resultado vuelve a revisión sin convertir la estimación en un despacho. Jefatura puede consultar la evidencia en Seguimiento de obra.

## Cerrar

Una vez terminada la llamada, comprueba los acuses. Pausa la regla, cancela las gestiones que queden abiertas desde Seguimiento, detén el worker privado antes de restablecer el anterior y retira el túnel y los canales reales. Conserva la base con la reserva de voz. El vencimiento absoluto bloquea nuevos envíos incluso si la regla quedó activa.

```sh
node qa/private-supply-control.cjs pause
piloto_compose stop worker tunnel gateway
node qa/private-supply-voice.cjs off
piloto_compose up -d --wait api
piloto_compose restart web
node qa/private-supply-control.cjs status
```

Restablece el worker anterior únicamente si estaba en ejecución. Retira el token temporal del archivo privado al finalizar el ensayo. No hace falta modificar la aplicación de Twilio ni los webhooks de otras instalaciones.
