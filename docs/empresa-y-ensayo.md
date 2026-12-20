# De la constructora al cierre de una entrega

**Meta del próximo ensayo**. Con teléfonos reales del equipo y una orden ficticia, obtener un compromiso comprobable, recibir el material en dos partes y devolver a terreno un cierre verificado. En el [ensayo anterior](superpowers/plans/2026-12-19-flujo-agentico-de-obra.md#evidencia-de-implementación) terreno y bodega discreparon. La consulta de disponibilidad probó la voz, pero quedaron pendientes el compromiso, las guías y el cierre.

Preparar **todas las obras en simulación**. La copia privada admite varias obras con seis reglas por obra. Para probar los canales reales se autoriza una combinación concreta de **obra, regla y faltante**. Las demás obras sirven de control y sus reglas quedan pausadas.

Usar una copia privada de la [planilla de trabajo](ejemplos/preparacion-constructora.xlsx). En **Obras** registrar una fila por edificio. En **Equipo** registrar una por persona y cargo en cada obra. En **Reglas** repetir las seis filas por obra y anotar qué se probó. En **Control** sustituir los cargos por los responsables acordados y agregar el folio o respaldo de cada paso. **Alerce** compara los saldos observados con los esperados. La carga de datos y la activación se hacen en Dextraba.

## 1. Dar de alta la empresa y sus obras

| Orden | Responsable y acción | Comprobación para avanzar |
| --- | --- | --- |
| 1 | Operaciones reúne la nómina de obras activas, edificios, responsables, turnos, feriados, directorio de proveedores, plan vigente y saldos a una misma fecha. Define la obra piloto y otra de control si hay más de una. | Cada obra tiene código único, responsable y fuente de inventario. Si solo hay una obra, usar una segunda ficticia en QA para probar el aislamiento. |
| 2 | Administración abre **Crear constructora** una sola vez en la instancia de simulación. Ingresa nombre, identificador, RUT si corresponde, administrador y obra inicial. Si ya existe, comprueba la identidad antes de continuar. | El alta crea `OBRA-01`, `ED-01` de cinco pisos, presupuesto inicial y el primer administrador con permisos de empresa y de esa obra. Ajustar los valores iniciales para evitar duplicados. |
| 3 | En **Obras y Edificios**, administración registra el resto de la cartera, edificios, pisos, gasto fijo diario en CLP y jornada local. Contrasta los calendarios y las cuentas presupuestarias con Operaciones. | La cartera coincide con la nómina. Dos edificios de una obra comparten bodega. No duplicar el saldo por edificio. |
| 4 | En **Equipo y permisos**, crear una cuenta por persona. En **Editar obras**, asignar cada par obra y cargo. Registrar suplencias por separado. Probar con sesiones distintas. | Gerencia ve la cartera, un integrante de A no ve B y un auditor no aprueba. Cada obra tiene un administrador que puede publicar y autorizar. |
| 5 | En **Contactos**, Adquisiciones registra a cada proveedor externo, su empresa, obra, especialidad, canal y coincidencia con el nombre de proveedor de la OC. Revisar los avisos de stock del equipo. | La vista previa resuelve el contacto de la orden y tres personas internas distintas. Ninguna exclusión, contacto de otra obra ni teléfono compartido. |
| 6 | Bodega y Adquisiciones concilian SKU, unidad, cantidad disponible, reservas y saldo de OC. En inventario local, administración puede usar **Registrar material**. Para la OC usar una orden ya existente, una fuente ERP o los datos del ensayo. | Se puede rastrear la orden hasta el material y proveedor correctos. Registrar material no crea una OC. El ERP conectado es de lectura. |
| 7 | Administración de obra publica la Gantt con sus códigos WBS, dependencias y calendario. En **Trabas y Decisiones**, revisar el plan semanal con `gantt_ref`, fecha, frente, material, unidad y cantidad. | Una partida vinculada, demanda verificable y faltante esperado. Detenerse en **Revisar archivo** hasta configurar las reglas. Una publicación silenciosa queda excluida de la coordinación semanal. |

### Quién interviene

| Alcance | Cargo | Decisión o tarea |
| --- | --- | --- |
| Empresa | Administración (`TENANT_ADMIN`) y Operaciones (`OPERATIONS_MANAGER`) | Administrar accesos y revisar la cartera. El administrador de empresa controla los canales del piloto. |
| Obra | Administrador de obra (`SITE_ADMIN`) | Publicar, autorizar el despacho e intervenir si hay una discrepancia. Revisar por separado cualquier gasto. |
| Obra | Jefatura (`SITE_CHIEF`) y Adquisiciones (`PROCUREMENT`) | Jefatura recibe el resumen y verifica. Adquisiciones valida la promesa y acredita el cumplimiento. |
| Obra | Obrero (`FIELD_WORKER`) y bodeguero (`WAREHOUSE_KEEPER`) | Terreno confirma cuánto **falta**. Bodega confirma cuánto **hay** y registra guías. Jefe de terreno (`FIELD_CHIEF`) coordina el frente. |
| Obra | Prevención (`HSE_OFFICER`), BIM (`BIM_COORDINATOR`), maquinaria (`MACHINERY_CHIEF`), operador (`OPERATOR`) y auditor (`AUDITOR_ITO`) | Asignar según la dotación. Prevención atiende urgencias, BIM y maquinaria revisan restricciones de su especialidad, el operador reporta y el auditor consulta. |
| Externo | Proveedor (`SUPPLIER`) | Confirmar por voz qué cantidad llegará o se despachará, en qué fecha y en qué franja. No necesita acceso interno. |

**Obras con varias cuadrillas.** En **Automatizaciones → Coordinar abastecimiento → Responsables de esta regla**, elegir un titular para terreno, bodega y, al habilitar el resumen, jefatura. La selección automática solo funciona si existe una persona activa para ese cargo. Para fijar a una persona aunque después cambie la dotación, elegir su nombre. Guardar en pausa y simular. Al cambiar la obra de un borrador se limpian las selecciones. Si un titular pierde su cargo o desactiva sus avisos, revisar la regla antes de continuar. No se contacta al suplente por defecto.

## 2. Preparar las automatizaciones por obra

En **Automatizaciones**, elegir la obra concreta, guardar cada regla pausada y simularla. Revisar el historial de reglas existentes y las preferencias de aviso de cada persona. Para configurar el resumen por WhatsApp a jefatura usar una cuenta de administración de empresa u Operaciones. Los siguientes son ajustes propuestos. Solo A1 participa en el ensayo telefónico.

| Regla y forma de ejecución | Cuándo aplica | Acción y criterio de prueba |
| --- | --- | --- |
| A1. Faltante semanal, continua | Semana publicada con avisos y faltante de al menos una unidad en el ejemplo | En **Coordinar abastecimiento**, elegir proveedor de la OC, resumen a jefatura, respetar horario, llamada y luego escalamiento interno. Debe abrir una gestión y esperar las dos respuestas. |
| A2. OC retrasada o sin despacho, continua | Orden abierta sin despacho solicitado o con plazo vencido | Revisar el listado de órdenes anteriores que entrarían al activar. Probar en simulación que la misma OC y SKU de A1 conserva un caso. No enviar un despacho manual en paralelo. |
| A3. Aviso crítico de terreno, por evento | Reporte de WhatsApp independiente con riesgo HSE | Avisar a Prevención y comprobar la urgencia vinculada. Una respuesta a una pregunta de stock no debe disparar una segunda conversación. Acusar recibo no libera la partida. |
| A4. Traba de cronograma, revisión manual | Restricción abierta en ruta crítica | Generar una propuesta en Trabas y Decisiones para administración. Verificar que el gasto sigue pendiente de aprobación. |
| A5. Presupuesto, revisión manual | Cuenta sobre el umbral acordado con Operaciones, por ejemplo 85 % | Mostrar alerta interna y contrastar comprometido más gastado con el presupuesto de la cuenta. Probar debajo y encima del umbral. |
| A6. Tareas vencidas, revisión manual | Tarea pendiente fuera de plazo | Revisar con jefatura al inicio del turno. Excluir los casos ya avisados por el seguimiento continuo antes de ejecutar otra notificación. |

En A3–A6 comprobar primero el resultado con **Simular**. Para A4–A6 asignar a una persona la ejecución desde **Mis reglas**. El catálogo de disparadores no garantiza un barrido periódico. Comprobar la regla con historial y destinatarios antes de considerarla operativa.

## 3. Ensayar sin contactar a nadie

- [ ] En la empresa completa, usar WhatsApp, voz y correo en `sim`. Simular A1 con las reglas restantes pausadas. Para probar la ejecución, activar A1 en simulación y publicar una semana de prueba **con avisos autorizados** por el administrador de obra. Confirmar que B conserva sus saldos y no recibe la gestión de A.
- [ ] Revisar **Automatizaciones → Seguimiento de obra**. Reimportar la misma necesidad y comprobar que no se abre otro caso. Probar por separado un contacto ambiguo, una diferencia de stock y una guía repetida.
- [ ] Ejecutar el [ejemplo Alerce](ejemplos/ensayo-alerce.json) desde la raíz con Node y Docker. Este comando genera contactos sintéticos para la red aislada de QA. Usa una base efímera y proveedores simulados.

```sh
node -e '
const data = {scenario: require("./docs/ejemplos/ensayo-alerce.json")}
for (const [i, role] of ["FIELD_WORKER","WAREHOUSE_KEEPER","SUPPLIER","SITE_CHIEF"].entries())
  data[role] = {name: ["Terreno","Bodega","Proveedor","Jefatura"][i], phone: "+569" + String(i+1).padStart(8,"0")}
console.log(JSON.stringify(data))
' | sh qa/rehearse-supply.sh
```

**Resultado esperado del comando**. Cuatro destinatarios comprobados, cinco mensajes simulados (incluye un aviso de vencimiento provocado por el reloj de prueba), una llamada simulada, saldos 34 → 20 → 0 y cierre verificado. El ensayo comprueba que una guía repetida no suma dos veces y que una urgencia vinculada bloquea la verificación. La prueba de cartera y las reglas A2–A6 se comprueban aparte.

## 4. Autorizar una prueba privada con teléfonos reales

1. Acordar con los cuatro participantes el propósito, el horario de Santiago y quién puede detener la prueba. Usar una OC, guías y existencias ficticias. Guardar los teléfonos completos y las claves únicamente en la configuración privada. En el acta usar alias y folios.
2. Conservar el historial y la reserva de la prueba anterior. El [preparador](../qa/private-supply-setup.cjs) exige una base vacía. Para una **nueva prueba autorizada**, usar una copia aislada con directorio privado y volumen de base propios, sin otra instancia ocupando el puerto. El [control](../qa/private-supply-control.cjs) selecciona por identificador la regla de la obra elegida y exige que las demás sigan pausadas. No regenerar claves ni borrar reservas para repetir un intento incierto.
3. Seguir la [guía técnica del piloto](piloto-local.md). Usar cuatro móviles distintos con formato `+569XXXXXXXX`. En esta configuración quien representa al proveedor presta también el emisor de WhatsApp. Solo terreno, bodega y jefatura reciben WhatsApp. La línea de Twilio llama únicamente al proveedor. El correo queda simulado.
4. Preparar al equipo antes de ejecutar `scope`. Desde ese momento corren **59 minutos**, incluida la conexión de voz y WhatsApp. El importador ya crea la semana con avisos y la regla pausada. No volver a importar. Verificar con `preview` una coincidencia, saldo 34, cuatro destinos enmascarados y cero misiones creadas.
5. Tras comprobar el túnel, la voz y el uso exclusivo del perfil de WhatsApp, repetir `preview`. Exigir ambos modos reales, emisor correcto, `voiceReady`, modelo `gpt-live-1.2`, cero intentos, cero casos, regla pausada y horario vigente. Si falla algo, mantener la pausa.

Usar sesiones independientes de administración, Adquisiciones, bodega y jefatura. Antes de activar, comprobar que el auditor solo consulta y que los titulares de la obra elegida no acceden a la obra de control. La [guía del piloto](piloto-local.md) indica dónde encontrar las credenciales de cada rol.

## 5. Ejecutar el recorrido acordado

Los comandos de control se invocan como `node qa/private-supply-control.cjs <acción>`. **`activate` inicia comunicaciones reales**. Solo ejecutarlo con la autorización vigente. Las frases de ejemplo corresponden al escenario ficticio.

| Paso | Acción de la persona | Evidencia antes de avanzar |
| --- | --- | --- |
| 1 | Administración ejecuta `activate` una vez y observa con `status` o `watch`. | Un caso en `CHECK_STOCK` para `REV-02`, `CER-01`, `OC-PRUEBA-01`. Demanda 42, bodega 8, faltan 34. |
| 2 | Terreno responde al chat individual «Faltan 34 unidades de cerámicos esmaltados». Bodega responde al suyo «Tenemos 8 unidades disponibles». | Ambas respuestas vinculadas dentro de 15 minutos hábiles, saldo vigente, `CONTACT_SUPPLIER` y `trialReady=true`. Si cambió un dato, informar la diferencia. |
| 3 | Administración confirma el destino y ejecuta `trial-call` una sola vez. El proveedor responde «Confirmo la llegada de 34 unidades mañana entre las 13 y las 16». | Una llamada de hasta tres minutos, evidencia del interlocutor, fecha local correcta, tipo de entrega y franja. Jefatura recibe el resumen. `VALIDATE_COMMITMENT` conserva el saldo de 34. |
| 4 | En **Trabas y Decisiones**, administración autoriza el despacho de prueba. En **Planificación → Gantt y presupuesto → Seguimiento**, Adquisiciones registra fecha y respaldo de la promesa. | Una tarea de Adquisiciones ligada a la traba, folio y `TRACK_RECEIPT`. No hay compra ni recepción por la sola promesa. |
| 5 | Simular una entrega anticipada en **Obras y Edificios → Bodega**, seleccionar la OC y registrar 14 con guía `ALERCE-A`. | Stock 22, saldo de OC y faltante 20. La tarea sigue abierta. No esperar a mañana en la prueba telefónica. |
| 6 | Bodega registra otras 20 con `ALERCE-B`. Adquisiciones acredita el cumplimiento con ambas guías y jefatura verifica con su propia cuenta. | Stock 42, OC y faltante en cero, `VERIFY`, tarea `VERIFIED`, aviso de cierre a terreno y caso `CLOSED`. Comprobar acuses y folios. |
| 7 | Administración ejecuta `pause`, conserva la evidencia y sigue el [apagado de canales](piloto-local.md#cerrar). | Regla pausada, túnel retirado, canales simulados y worker anterior restablecido solo si estaba activo. |

**Cuándo detener la prueba**. Ante una discrepancia, silencio, guía pendiente, baja o contacto incierto, registrar el motivo y revisar con jefatura. Si la voz no deja evidencia suficiente, no remarcar. La opción `availability` es una prueba informativa distinta y consume la misma reserva al llamar. Si hay una urgencia, mantener el bloqueo hasta su resolución autorizada. Si vence la ventana, pausar y anotar el último paso comprobado. Un envío aceptado puede seguir en curso.

## 6. Decidir si se amplía

Guardar por ejecución la obra, fecha y hora, folio de caso, rol y autor de cada decisión, saldos, guías, acuses, duración, desvíos y responsable de corregirlos. Evitar teléfonos, textos privados o grabaciones en el repositorio.

- **Cierre completo** requiere dos confirmaciones, una llamada con compromiso validado, dos guías, una tarea verificada, aviso final confirmado y ningún contacto duplicado o ajeno. En vivo sin vencimiento se esperan cuatro WhatsApp si no hubo aclaraciones.
- **Revisión correcta** acredita que el sistema se detuvo ante una excepción. Dejar pendiente la prueba de cierre.
- **Ampliación** requiere además verificar la separación de permisos, el aislamiento entre obras y cada regla que se quiera activar. Repetir obra por obra, empezando por A1, con su propio responsable, horario y vista previa. No copiar teléfonos ni habilitar la cartera completa de una vez.
