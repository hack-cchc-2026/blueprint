<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/imagenes/portada-oscura.png">
    <img src="docs/imagenes/portada.png" width="100%" alt="dextraba · Planificación y control de obra · Equipo Blueprint, Hack CChC 2026">
  </picture>
</h1>

**¿Alcanza lo que hay en bodega para la pega de la próxima semana?**

dextraba es una aplicación web para que el equipo de obra detecte a tiempo qué puede frenar a una cuadrilla. Cruza el plan semanal con las existencias en bodega y las órdenes de compra. Si falta material, puedes ver qué partidas se atrasan, coordinar el despacho y calcular si conviene pagar un flete urgente.

[Levantar la demo](#cómo-levantar-el-proyecto-con-docker) · [Probar un caso de obra](#recorrido-de-planificación) · [Conectar el ERP](#probar-el-erp-de-construcción) · [Desarrollar](#desarrollo-local) · [Referencia técnica](docs/referencia-tecnica.md)

## Cómo levantar el proyecto con Docker

Necesitas **Git** y **Docker** con Compose actualizado. Abre Docker Desktop o inicia el servicio de Docker y comprueba que `docker compose version` funcione. Para la demo, deja vacías las claves de OpenAI, Twilio y Resend. Tampoco necesitas instalar Node.js ni vincular un teléfono.

### 1. Clona el repo

```sh
git clone https://github.com/hack-cchc-2026/blueprint.git
cd blueprint
cp -n .env.example .env
```

Si ya tienes el repo, ejecuta solo la última línea desde la raíz, donde está [`docker-compose.yml`](docker-compose.yml). La opción `-n` conserva tu `.env` si ya existe. En PowerShell usa `if (!(Test-Path .env)) { Copy-Item .env.example .env }` en vez de `cp -n`.

### 2. Activa la demo y los simuladores

En una instalación nueva, abre `.env` y **reemplaza** estas cinco líneas. La [plantilla](.env.example) viene con las cuentas de prueba desactivadas y los canales en modo real.

```dotenv
NODE_ENV=demo
AUTO_SEED_DEMO=true
WA_TRANSPORT=sim
VOICE_TRANSPORT=sim
EMAIL_TRANSPORT=sim
```

> **Ojo con los datos reales.** Usa una base aparte para la demo. Si ya tienes una instalación con credenciales o una cuenta de WhatsApp vinculada, deja su configuración intacta y usa el [entorno desechable](#probar-el-erp-de-construcción).

### 3. Levanta la web y entra a la obra

```sh
docker compose up --build -d --wait web
```

Compose levanta PostgreSQL, Redis, la API y la web. La API aplica las migraciones y carga dos constructoras con tres obras de ejemplo. El proceso que se conecta a WhatsApp real (`worker-wa`) queda fuera de este arranque.

Abre **[localhost:5173](http://localhost:5173)**. En **Cuentas de prueba**, elige **Constructora Andes · Administrador** y haz clic en **Entrar a mi constructora**. También puedes ingresar con `admin@andes.cl` y la clave `Destraba2026!`.

Para comprobar que la demo quedó activa, abre [el estado de la API](http://localhost:4000/api/v1/health). Deberías ver `"status":"ok"` y `"demo":true`.

<details>
<summary><strong>Cómo detener la app, cambiar puertos o revisar un error</strong></summary>

| Si necesitas… | Haz esto desde la raíz |
| --- | --- |
| Revisar qué levantó | Ejecuta `docker compose ps` y `docker compose logs --tail=100 api web`. |
| Resolver un conflicto en el puerto 5432 | Si ya tienes PostgreSQL en tu equipo, cambia `POSTGRES_PORT=5433` en `.env`. Mantén el puerto interno de la base en `5432`. |
| Usar otros puertos | Cambia `WEB_PORT` (5173), `API_PORT` (4000) o `REDIS_PORT` (6379) y ajusta las direcciones que abras en el navegador. |
| Recuperar los accesos de prueba | Revisa `NODE_ENV=demo` y `AUTO_SEED_DEMO=true`. Una variable exportada en tu terminal puede tener prioridad sobre `.env`. |
| Aplicar cambios en `.env` | Ejecuta de nuevo `docker compose up -d --wait web`. Agrega `--build` si cambiaste código. |
| Detener y retomar | Usa `docker compose stop` y luego `docker compose start`. Para retirar los contenedores y conservar los volúmenes, usa `docker compose down`. |

Si falla una migración, revisa la [guía de recuperación](docs/referencia-tecnica.md#migraciones-y-recuperación) antes de tocar la base. `docker compose down -v` borra los volúmenes, incluidos los datos de la obra.

</details>

## Recorrido de planificación

### 1. Revisa la orden de compra

En **Obras y Edificios**, elige **Conjunto Cordillera** (`CORD-01`). Los dos edificios comparten bodega. La orden de compra (OC) `OC-412` es por 20 WC y solo han llegado 5. Los otros 15 siguen pendientes de despacho.

![Conjunto Cordillera con sus dos edificios, el gasto fijo diario, la OC-412 y las cinco unidades en bodega](docs/imagenes/cordillera.png)

### 2. Sube el plan semanal

En **Trabas y Decisiones**, elige Cordillera. Haz clic en **Adjuntar Excel o CSV**, selecciona [`docs/ejemplos/sanitarios-cordillera.csv`](docs/ejemplos/sanitarios-cordillera.csv) del repo y pulsa **Revisar archivo**. Esta vista previa consulta la disponibilidad sin publicar. Pulsa **Subir plan** para guardar la semana. Los avisos y las automatizaciones empiezan desactivados. Para probarlos, revisa las reglas y los destinatarios y autoriza esa carga con la cuenta de administración de obra.

La cuadrilla necesita 20 WC para el cuarto piso. Deberías ver **Faltan 15 unidades** junto a la OC pendiente. El pedido por sí solo no aumenta el stock. Con la configuración de la demo, los avisos al equipo son simulados. Deja el despacho pendiente para probar el siguiente paso.

![Faltante de 15 WC en la partida SEM-01, con la orden pendiente y los avisos simulados al equipo](docs/imagenes/faltante.png)

### 3. Mira cuánto se corre la entrega

En **Planificación → Gantt y presupuesto**, abre **Conjunto Cordillera**. La columna `gantt_ref` de la planilla vincula la tarea semanal `SEM-01` con la partida `B` de la carta Gantt. Si el código no coincide con una partida publicada, la traba queda visible, pero fuera del pronóstico.

En este ejemplo, la columna `Atraso_Dias` declara tres días de atraso. Si falta el plazo o la referencia, usa **Vincular partida y ajustar atraso** en la traba para registrar el supuesto y su fundamento. Como tiene dos días de holgura, la entrega se corre solo un día, del 22 al 23 de diciembre. Ese día extra suma **$1.200.000** en gastos fijos de obra.

![La Gantt compara la línea base y la fecha prevista. La ruta crítica se marca en rojo y la entrega se atrasa un día](docs/imagenes/gantt.png)

### 4. Decide si conviene pagar el flete

Vuelve a **Trabas y Decisiones → Bloqueos** y pulsa **Evaluar destrabe**. Escribe «Flete urgente», ingresa `400000` como costo en pesos y elige **2 días** por recuperar.

En la simulación, la obra vuelve a su fecha original. El flete cuesta $400.000 y evita $1.200.000 de gasto fijo. El **beneficio neto proyectado es de $800.000**. Puedes comparar montos sin aprobar la medida. **Aprobar y registrar folio** deja la decisión en la bitácora.

![Simulador de Cordillera con el costo del flete, los días recuperados y el beneficio neto proyectado de $800.000](docs/imagenes/flete.png)

### 5. Comprueba que el material llegó

En **Trabas y Decisiones**, autoriza el despacho o aprueba la medida del simulador. Abre **Ver seguimiento** y registra el compromiso con fecha y respaldo. La autorización de despacho conserva el faltante y los días en riesgo. Una medida aprobada en el simulador ajusta la proyección según los días que se espera recuperar.

En una obra con inventario local, abre **Obras y Edificios** y registra la entrada del material existente. Selecciona la OC y agrega la guía. Para probar una recepción parcial de la OC-412, registra 6 WC y luego los otros 9 con otra guía. Si usas el ERP conectado, registra la recepción en el simulador del ERP y vuelve a subir el plan para consultar el nuevo saldo.

Para que el equipo mantenga la coordinación aunque se cierre el navegador, abre **Automatizaciones → Coordinar abastecimiento**. Selecciona la obra, simula los contactos y activa la regla cuando corresponda. En **Seguimiento de obra** verás el saldo, las respuestas de terreno y bodega, la propuesta del proveedor y los vencimientos. [Cómo configurar los agentes y validar sus decisiones](docs/seguimiento-de-obra.md#coordinación-continua).

En **Seguimiento**, completa la tarea con el comprobante y verifica la entrega con el rol de jefatura o administración de obra. [Consulta los estados, permisos y pruebas de cierre](docs/seguimiento-de-obra.md).

## Qué más puedes probar

| En la app | Qué puedes hacer |
| --- | --- |
| **Planificación** | Elige la demo de baño de tres semanas o sube [esta planilla](datasets/planificacion-bano-3-semanas.csv). Revisa qué falta para instalar la cerámica, el WC y la grifería. Cambia entre cuadrilla propia y subcontratista. |
| **Obras y Edificios** | Registra entradas de materiales, revisa solicitudes de bodega y pide el saldo de una OC. [Solicitar un despacho](docs/referencia-tecnica.md#solicitar-despacho-por-whatsapp) deja el stock intacto hasta la recepción. |
| **Reportar urgencia** | Registra un riesgo de seguridad en terreno y sigue su estado en **Trabas y Decisiones**. |
| **Automatizaciones** | Prueba una [regla de aviso a Adquisiciones](docs/referencia-tecnica.md#crear-una-automatización-con-tus-palabras) si una OC se atrasa. Simula las coincidencias y revisa el resultado. Las reglas nuevas se guardan en pausa. |
| **Equipo y permisos** | Asigna cargos por obra y configura quién recibe los avisos. |

<img src="art/assistant-owl/animated/blueprint.png" width="80" align="left" alt="Destrabito, el búho con casco">

**Destrabito**, el [asistente de obra](docs/asistente.md), está en la esquina de la pantalla. Prueba «Lista mis obras» o «Abre planificación». Estas instrucciones funcionan sin una clave de IA. Para hacer cambios desde el asistente, revisa la propuesta y pulsa **Confirmar**.

<br clear="left">

### Cuentas de prueba locales

Todas usan la clave `Destraba2026!`. Prueba cambiar de cuenta para ver qué información le corresponde a cada integrante.

| Correo | Acceso de ejemplo |
| --- | --- |
| `admin@andes.cl` | Administración de Andes y de la obra Cordillera. Puede publicar planes y resolver decisiones en Cordillera. |
| `gerencia@andes.cl` | Gerencia de Operaciones. Ve Cordillera y Poniente. |
| `jefe@andes.cl` | Jefatura de obra en Cordillera. |
| `bodega@andes.cl` | Bodega de Cordillera. |
| `prevencion@andes.cl` | Prevención de riesgos en Cordillera. |
| `compras@andes.cl` | Adquisiciones en Cordillera. |
| `auditor@andes.cl` | Inspección técnica de obra (ITO) en Cordillera, con acceso de consulta. |
| `admin@litoral.cl` | Administración de Constructora Litoral. Solo ve Obra Puerto. |

Para partir con tu propia constructora, usa una base nueva, `NODE_ENV=production`, `AUTO_SEED_DEMO=false` y credenciales propias. Mantén los canales en `sim` mientras pruebas. Elige **Crear constructora** y sigue la [guía para publicar la primera línea base](docs/referencia-tecnica.md#publicar-un-plan-de-obra).

## Probar el ERP de construcción

La demo anterior usa la bodega local. Esta alternativa levanta **otra instancia** de dextraba junto a [Cordillera ERP](erp/README.md), con bases desechables y proveedores de prueba. Funciona sin el `.env` del repo. Desde la raíz, en Bash o Zsh, ejecuta el bloque completo.

```sh
demo_cordillera() {
  docker compose --env-file /dev/null -p blueprint-erp-demo \
    -f qa/compose.yaml -f qa/browser.yaml \
    -f docker-compose.erp.yml -f qa/erp.yaml "$@"
}

demo_cordillera up --build -d --wait web worker model erp
demo_cordillera port erp 3910
```

1. Abre [dextraba en el puerto 55174](http://127.0.0.1:55174), entra con `admin@andes.cl` y abre **Abastecimiento ERP**.
2. Adjunta el [CSV de Cordillera](datasets/planificacion-semanal-cordillera.csv) o su [versión Excel](datasets/planificacion-semanal-cordillera.xlsx). Haz clic en **Comparar con plan**. Faltan **15 WC**.
3. Abre la dirección que imprimió el último comando con `http://` al inicio. En el ERP cambia la recepción **acumulada** de la OC-412 a `12` y pulsa **Guardar recepción**. Vuelve a comparar en dextraba. Ahora faltan **8 WC**.

**Comparar con plan** es de solo lectura. **Subir plan** en **Trabas y Decisiones** guarda la carga, registra los faltantes y puede activar avisos. Si quieres simular esos avisos en esta instancia, entra antes a [/dev-test](http://127.0.0.1:55174/dev-test) y selecciona **Usar simulador** para voz y WhatsApp.

Para cerrar ambas aplicaciones de prueba y descartar sus datos, ejecuta `demo_cordillera down` en la misma terminal. Si quieres conservar las recepciones, revisa la [configuración con volumen persistente](docs/referencia-tecnica.md#conectar-un-erp).

## Desarrollo local

| Carpeta | Contenido |
| --- | --- |
| [`front/`](front/) | Interfaz en React, TypeScript y Vite. Nginx sirve la compilación y reenvía `/api`. |
| [`back/api/`](back/api/) | API NestJS con sesiones, permisos, planificación, bodega e integraciones. |
| [`back/packages/database/`](back/packages/database/) | Esquema Prisma, migraciones y datos de ejemplo para PostgreSQL 16. |
| [`back/packages/shared/`](back/packages/shared/) | Tipos, validaciones y cálculos de plazos y costos compartidos con la web. |
| [`back/worker-wa/`](back/worker-wa/) | Proceso de WhatsApp Web con BullMQ y Redis 7. |
| [`erp/`](erp/) · [`datasets/`](datasets/) · [`qa/`](qa/) | ERP de prueba, planillas de ejemplo y pruebas de integración. |

Para trabajar fuera de los contenedores, usa **Node.js 22 actualizado y npm**. Instala las dependencias desde la raíz en Bash o Zsh. El backend usa espacios de trabajo de npm y el frontend tiene su propia instalación.

```sh
(cd back && PUPPETEER_SKIP_DOWNLOAD=true npm ci)
(cd front && npm ci)
```

Para editar la interfaz con recarga automática, deja la API de Docker en el puerto 4000. Ejecuta este comando y abre [la web de desarrollo](http://127.0.0.1:5174).

```sh
(cd front && VITE_PROXY_TARGET=http://127.0.0.1:4000 npm run dev -- --host 127.0.0.1 --port 5174)
```

### Pruebas locales

Desde la raíz, en otra terminal, puedes correr las pruebas sin conectar proveedores reales.

```sh
(cd back && npm test)
(cd front && npm test && npm run build)
(cd erp && npm test)
```

### Probar el motor de planificación y costos

Con las dependencias de `back/` instaladas, ejecuta desde la raíz estas pruebas de ruta crítica, holguras, sobrecostos y conversiones en UF.

```sh
(cd back && npm run build --workspace=@destraba/shared && node --test test/d02-*.test.cjs)
```

[Ejemplo de cálculo con código](docs/referencia-tecnica.md#motor-de-planificación-y-costos) · [Pruebas de integración](qa/README.md) · [API y variables de entorno](docs/referencia-tecnica.md) · [Vincular WhatsApp](docs/referencia-tecnica.md#vincular-whatsapp) · [Configurar llamadas](docs/referencia-tecnica.md#configurar-y-comprobar-la-voz)
