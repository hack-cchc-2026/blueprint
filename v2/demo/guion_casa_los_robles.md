# Guion Demo Comercial — Dextraba (Caso: Casa Los Robles)

- **Duración objetivo:** ~5 minutos (05:00)
- **Resolución:** 1920 × 1080 (Full HD, 30 fps)
- **Obra única:** Casa Los Robles (`CASA-01`, vivienda unifamiliar de 185 m²)
- **Planificaciones (2):**
  1. Carta Gantt Maestra (Planificación Macro de inicio a fin, 8 partidas `G-01` a `G-08`)
  2. Planificación Semanal Lookahead a 3 Semanas (Terminaciones vinculadas a `G-04`, `G-05`, `G-06`)
- **Voz:** Español latinoamericano profesional (ElevenLabs vía `ELEVENLABS_API_KEY`)

---

## Escena 1 · El Problema (`00:00 – 00:45`)
**En pantalla:** Placa ejecutiva animada mostrando la desconexión habitual en una obra residencial (Excel, ERP, correos, chats sueltos, atrasos descubiertos el lunes).

> Construir una casa parece simple en el papel, pero en obra la realidad es otra. La planificación maestra vive en un Excel, el stock de materiales en un ERP, las compras en correos y la coordinación con bodega, proveedores y maestros se pierde en decenas de chats y llamadas sueltas. ¿El resultado? El jefe de terreno planifica su semana convencido de que el lunes podrá instalar la cerámica, pero recién el lunes a las ocho de la mañana descubre que faltó fragüe, no había focos de iluminación o el despacho se atrasó. Ese pequeño bloqueo detiene a la cuadrilla completa, genera sobrecostos y corre toda la fecha de entrega de la casa.

---

## Escena 2 · Presentación de la Solución (`00:45 – 01:15`)
**En pantalla:** Navegador al 100% (`1920×1080`) abriendo Dextraba en `/` (`Casa Los Robles`). Recorrido suave por la barra superior (`Catálogo`, `Equipo`, `Subir Excel`, `Configuración`) y el tablero principal.

> Para resolver este problema nace Dextraba: una plataforma agéntica que centraliza la planificación de tu obra y se encarga de liberar las restricciones antes de que se conviertan en atrasos. Dextraba conecta tu Carta Gantt maestra, tu planificación semanal, el inventario en vivo del ERP y a todo tu equipo en un solo lugar, con agentes autónomos capaces de verificar stock, escribir por WhatsApp y llamar por teléfono para destrabar cada partida antes del lunes.

---

## Escena 3 · Gestión de la Obra (`01:15 – 02:00`)
**En pantalla:** Navegación a `/configuracion` → `Obra, Gantt y ERP` mostrando la ficha de `Casa Los Robles (CASA-01)` y el inventario/OCs en vivo del ERP; luego navegación a `/equipo` mostrando el directorio estilo Google Contacts con los 4 responsables ficticios agrupados por equipo (`Jefatura`, `Bodega`, `Proveedores`, `Cuadrilla Terreno`), filtrando por `Proveedores` y volviendo a `Contactos`.

> Veamos cómo funciona en una obra real: la construcción de Casa Los Robles, una vivienda unifamiliar de ciento ochenta y cinco metros cuadrados. Aquí centralizamos la ficha del proyecto, la conexión en vivo al ERP —donde vemos el stock exacto de bodega y las órdenes de compra abiertas— y la Carta Gantt maestra. Además, en la sección de Equipo organizamos a todos los contactos por grupos operativos: Jefatura con Martín Soto, Bodega con Rodrigo Fuentes, Proveedores con Camila Vega y la cuadrilla de terreno con Diego Morales. Todo el proyecto comparte una única fuente de verdad.

---

## Escena 4 · Las Dos Planificaciones (`02:00 – 02:45`)
**En pantalla:** En `/configuracion` (`Obra, Gantt y ERP`), recorrido por la **Planificación 1: Carta Gantt Maestra** (`G-01` a `G-08`, destacando `G-04` en progreso y ruta crítica). Luego regreso a `/` mostrando la **Planificación 2: Planificación Semanal a 3 Semanas**, seleccionando Semana 1 (`G-04 Cerámica`), Semana 2 (`G-05 Puertas y Ventanas`) y Semana 3 (`G-06 WC y Grifería`) para evidenciar el vínculo automático con la Gantt.

> Casa Los Robles opera con exactamente dos planificaciones conectadas entre sí. La primera es la Carta Gantt Maestra, que define la ruta completa de inicio a fin: desde excavaciones y obra gruesa ya completadas, hasta terminaciones y entrega final. La segunda es la Planificación Semanal a tres semanas para el frente de terminaciones: en Semana Uno tenemos la Instalación de Cerámica en baño principal y cocina; en Semana Dos, puertas y ventanas termopanel; y en Semana Tres, artefactos sanitarios y grifería. Cada tarea semanal se valida automáticamente contra su código y fechas en la Gantt maestra.

---

## Escena 5 · Operación, Catálogo Condicional y Seguimiento (`02:45 – 03:30`)
**En pantalla:** Navegación a `/catalogo` abriendo `Instalación de Cerámica` (8 requisitos + flujo condicional paso a paso `SI en ERP falta stock → Bodega → Proveedor → Cuadrilla → Jefatura`). Luego regreso a `/` y apertura de `/automatizaciones` sobre `Instalación de Cerámica`, mostrando el flujo homologado con sus disparadores, accionables y condiciones sobre las 2 trabas reales detectadas.

> ¿Cómo sabe Dextraba qué revisar en cada partida? Gracias al Catálogo de Partidas. Para Instalación de Cerámica, el catálogo define los requisitos clave —cerámica, fragüe, niveladores, esmeril, cuadrilla e iluminación— y un flujo condicional paso a paso: primero consulta el ERP; si no hay dato, escribe a bodega; si falta stock, llama al proveedor; y si alguien no responde, escala a jefatura. Al abrir el plan de la partida en el editor de automatizaciones, vemos el mismo flujo homologado listo para ejecutarse sobre dos trabas reales detectadas hoy: falta confirmar los focos de iluminación en bodega y el despacho de fragüe y niveladores.

---

## Escena 6 · Comunicación mediante WhatsApp (`03:30 – 03:58`)
**En pantalla:** En `/automatizaciones`, clic en el Paso 1 (`WhatsApp → Rodrigo Fuentes`). **Composición dinámica:** el navegador reduce fluidamente su ancho de 1920px a 1480px (adaptando su layout en vivo) y aparece el teléfono simulado a la derecha mostrando WhatsApp con Rodrigo Fuentes: llega el mensaje de Dextraba, aparece "escribiendo…", Rodrigo confirma que los 2 focos LED y la extensión están separados en bodega, y en vivo en la plataforma el Paso 1 cambia a `Respondido` y libera la restricción. Luego el teléfono se retira suavemente y el navegador recupera el 100% del ancho.

> Ejecutamos la primera gestión: el agente envía un mensaje de WhatsApp a Rodrigo Fuentes en bodega para confirmar los focos LED y la extensión eléctrica, ya que ese dato no existe en el ERP. Observa cómo la conversación ocurre en tiempo real: Rodrigo recibe el contexto exacto de Casa Los Robles y responde confirmando que los equipos ya están separados para el lunes. Al instante, Dextraba interpreta la respuesta con inteligencia artificial y libera automáticamente la restricción en el checklist.

---

## Escena 7 · Comunicación mediante Llamada (`03:58 – 04:28`)
**En pantalla:** Selección y ejecución del Paso 2 (`Llamada → Camila Vega, Proveedora`). **Composición dinámica:** el navegador vuelve a reducir suavemente su ancho a 1480px y el teléfono aparece a la derecha mostrando la interfaz de llamada telefónica en curso con **Camila Vega (Materiales Cordillera SpA)**, onda de audio animada y subtítulos en vivo de la confirmación de despacho de fragüe y niveladores. Al colgar, la plataforma registra la respuesta, libera la restricción de materiales, el teléfono desaparece y el navegador vuelve al 100% de ancho.

> Para el fragüe y los niveladores faltantes en la ruta crítica, la situación requiere confirmación inmediata. El agente inicia una llamada telefónica directa a Camila Vega, nuestra proveedora de insumos. Durante la llamada, el agente detalla la partida, las cantidades faltantes y la fecha límite, y Camila confirma que el despacho llega mañana temprano a la obra. Al colgar, la llamada queda registrada con su transcripción y la traba de materiales queda completamente destrabada.

---

## Escena 8 · Resultado de la Operación y Cierre (`04:28 – 05:00`)
**En pantalla:** Regreso a `/` (`Planificación a 3 Semanas`) mostrando `Instalación de Cerámica — Baño Principal y Cocina` con **5/5 restricciones liberadas (100% verde, lista para partir el lunes)** y cierre comercial con placa de valor.

> Al volver al tablero principal de Casa Los Robles vemos el impacto directo: la partida crítica de Instalación de Cerámica pasó de bloqueada a cinco de cinco restricciones liberadas antes del viernes, con trazabilidad completa de cada validación en ERP, cada mensaje y cada llamada. Sin perseguir personas por chats sueltos y sin sorpresas el lunes en terreno. Con Dextraba, tu equipo planifica con certeza, protege la ruta crítica y entrega cada obra a tiempo.
