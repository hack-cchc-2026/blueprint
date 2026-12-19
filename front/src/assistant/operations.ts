import { z } from 'zod';
import { budgetBalanceClp } from '@shared/finance/money';
import {
  api, ApiError, formatClp, PROJECT_ROLE_TEXT, TENANT_ROLE_TEXT,
  type AuthUser, type ProjectItem, type TenantUserItem, type WorkingHours,
} from '../lib/api';
import { tool, findOne, requirePermission, normalize, type Tool } from './tools';
import { local } from './operations-language';
import { report as formatReport } from './report';

const reference = z.string().trim().min(1);
const project = reference.optional();
const code = reference.min(2).max(20).toUpperCase();
const name = reference.min(2).max(120);
const buildingName = name.max(80);
const floors = z.number().int().min(1).max(120);
const dailyClp = z.number().int().min(0).max(2_147_483_647);
const quantity = z.number().min(0.001).max(1_000_000_000).multipleOf(0.001);
const phone = reference.max(32);
type Level = AuthUser['tenantRole'];
const tenantRole = z.enum(Object.keys(TENANT_ROLE_TEXT) as [Level, ...Level[]]);
const role = z.enum(Object.keys(PROJECT_ROLE_TEXT) as [string, ...string[]]);
const eventLabels = {
  HSE_CRITICAL: 'Seguridad crítica', STOCK_SHORTAGE: 'Quiebre de stock',
  SCHEDULE_BLOCKER: 'Traba o atraso', DECISION_APPROVED: 'Decisión aprobada',
};
const dayLabels: Record<string, string> = { MON: 'Lun', TUE: 'Mar', WED: 'Mié', THU: 'Jue', FRI: 'Vie', SAT: 'Sáb', SUN: 'Dom' };
const defaultShift: WorkingHours = {
  days: ['MON', 'TUE', 'WED', 'THU', 'FRI'], start: '08:00', end: '18:00', timezone: 'America/Santiago', holidays: [],
};
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const workingHours = z.object({
  project, days: z.array(z.enum(Object.keys(dayLabels) as [string, ...string[]])).min(1).max(7).optional(),
  start: time.optional(), end: time.optional(), timezone: reference.optional(), holidays: z.array(z.string().date()).optional(),
});
const number = new Intl.NumberFormat('es-CL', { maximumSignificantDigits: 15 });
const site = (p: ProjectItem) => p.name + ' (' + p.code + ')';
const path = (p: ProjectItem) => '/#obra-' + p.id;
const money = (value: number | null) => value == null ? 'sin datos' : formatClp(value) + ' CLP';
const measure = (n: number, unit: string) => number.format(n) + ' ' + unit;
const shift = (s: WorkingHours) => s.days.map(d => dayLabels[d]).join(', ') + ' · ' + s.start + '–' + s.end +
  ' · ' + s.timezone + (s.holidays.length ? '\nFeriados · ' + s.holidays.join(', ') : '');
const employee = (u: TenantUserItem) => u.fullName + ' (' + u.email + ')';
const notification = (kind: keyof typeof eventLabels, channel: 'WHATSAPP' | 'CALL') =>
  eventLabels[kind] + ' por ' + (channel === 'CALL' ? 'llamada' : 'WhatsApp');
const success = (text: string, path: string) => ({ text, path, animation: 'success' });
const management = (user: AuthUser) => requirePermission(user.tenantRole === 'TENANT_ADMIN' || user.tenantRole === 'OPERATIONS_MANAGER');
const buildingFor = (p: ProjectItem, ref: string) => findOne(p.buildings, ref, b => [b.code, b.name, b.id], 'edificio');
const materialFor = (p: ProjectItem, ref: string) => findOne(p.resources ?? [], ref, m => [m.sku, m.name, m.id], 'material');
const targetFor = (users: TenantUserItem[], ref: string) => findOne(users, ref, u => [u.email, u.fullName, u.id], 'integrante');
function report(title: string, lines: string[], path: string, search?: string) {
  const rows = search ? lines.filter(row => normalize(row).includes(normalize(search))) : lines;
  return formatReport(title, rows.map(row => {
    const [name, ...details] = row.split(' · ');
    return { name, detail: details.join(' · ') };
  }), path);
}

// Accept alternate spellings only. The receipt still uses the exact catalog
// unit and quantity, with no numerical conversion.
function unitKey(value: string) {
  const unit = normalize(value).replace(/\.$/, '');
  if (/^(?:u|un|uds?|unid|unidad(?:es)?|piezas?)$/.test(unit)) return 'unidad';
  if (/^(?:kgs?|kilo(?:gramo)?s?)$/.test(unit)) return 'kg';
  if (/^(?:t|ton|toneladas?)$/.test(unit)) return 'ton';
  if (/^metros?$/.test(unit)) return 'm';
  if (/^(?:m²|metros? cuadrados?)$/.test(unit)) return 'm2';
  if (/^(?:m³|metros? cubicos?)$/.test(unit)) return 'm3';
  if (/^(?:lts?|litros?)$/.test(unit)) return 'l';
  return unit;
}

function checkQuantity(unit: string, n: number, requestedUnit?: string) {
  if (requestedUnit && unitKey(unit) !== unitKey(requestedUnit)) {
    throw new Error('La unidad del catálogo es ' + unit + '. Indica la cantidad en esa unidad.');
  }
  if (unitKey(unit) === 'unidad' && !Number.isInteger(n)) {
    throw new Error('Indica una cantidad entera de ' + unit + '.');
  }
}

function noChanges() {
  throw new Error('Indica qué datos quieres cambiar.');
}

// Network loss can occur after the server commits a warehouse movement.
// A new instruction creates a new idempotency key, so never suggest a blind retry.
async function warehouseWrite<T>(request: Promise<T>, check = 'la bodega') {
  try {
    return await request;
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) throw error;
    throw new Error('No pude confirmar el resultado. Revisa ' + check + ' antes de volver a solicitarlo.');
  }
}

const projectTools: Tool[] = [
  tool('list_projects', 'Listar o buscar obras visibles por código, nombre o ubicación.', z.object({
    search: reference.optional(),
  }), async (ctx, a) => report('Obras', ctx.projects.map(p => [
    site(p), p.location, p.buildings.length + ' edificios', money(p.siteFixedDailyClp) + ' diarios',
  ].filter(Boolean).join(' · ')), '/', a.search), local.projects),

  tool('inspect_project', 'Consultar ficha de obra, edificios, horario, presupuesto, stock local u órdenes de compra (OC).', z.object({
    project, topic: z.enum(['summary', 'buildings', 'hours', 'budget', 'stock', 'orders']), search: reference.optional(),
  }), async (ctx, a) => {
    const p = ctx.project(a.project);
    const title = site(p);
    const link = path(p);
    switch (a.topic) {
      case 'buildings':
        return report(title + ' · Edificios', p.buildings.map(b => b.code + ' · ' + b.name + ' · ' + b.floors + ' pisos'), link, a.search);
      case 'budget':
        return report(title + ' · Presupuesto', p.budgetAccounts.map(b => {
          const balance = budgetBalanceClp({
            budgetClp: b.budgetClp?.toString() ?? null, committedClp: b.committedClp?.toString() ?? null,
            spentClp: b.spentClp?.toString() ?? null,
          });
          return b.code + ' · ' + b.accountType + ' · presupuesto ' + money(b.budgetClp) +
            ', comprometido ' + money(b.committedClp) + ', gastado ' + money(b.spentClp) +
            ', saldo ' + (balance == null ? 'sin datos' : '$' + BigInt(balance).toLocaleString('es-CL') + ' CLP');
        }), link, a.search);
      case 'stock':
        return report(title + ' · Bodega local', p.stocks.map(s =>
          s.resource.sku + ' · ' + s.resource.name + ' · disponibles ' + measure(s.availableQty, s.resource.unit) +
          ', reservados ' + measure(s.reservedQty, s.resource.unit) +
          (s.pendingErpReceiptQty ? ', por conciliar con ERP ' + measure(s.pendingErpReceiptQty, s.resource.unit) : '')), link, a.search);
      case 'orders':
        return report(title + ' · Órdenes', p.purchaseOrders.map(o =>
          o.poNumber + ' · ' + o.supplierName + ' · ' + o.resource.name + ' · saldo ' + measure(o.remainingQty, o.resource.unit) +
          ' · ' + (o.status !== 'OPEN' ? 'cerrada' : o.dispatchRequested ? 'despacho solicitado' : 'sin solicitud de despacho') +
          (o.dispatchWaStatus ? ' · WhatsApp ' + ({ PENDING: 'en cola', UNKNOWN: 'sin confirmar', FAILED: 'fallido', SENT: 'enviado' })[o.dispatchWaStatus] : '')), link, a.search);
      default: {
        const hours = shift({ ...defaultShift, ...p.workingHoursJson });
        return { text: [title, a.topic === 'summary' && p.location, a.topic === 'summary' &&
          p.buildings.length + ' edificios · ' + money(p.siteFixedDailyClp) + ' diarios', hours].filter(Boolean).join('\n'),
          path: link, animation: 'blueprint' };
      }
    }
  }, local.inspect),

  tool('create_project', 'Crear obra con código y nombre. Gasto fijo diario en CLP opcional, predeterminado 1200000.', z.object({
    code, name, location: reference.optional(), dailyClp: dailyClp.optional(),
  }), async (ctx, a) => {
    management(ctx.user);
    if (ctx.projects.some(p => p.code.toUpperCase() === a.code)) throw new Error('Ya existe una obra con ese código.');
    const { dailyClp = 1200000, ...fields } = a;
    return {
      text: 'Crear la obra ' + a.name + ' (' + a.code + ')' + (a.location ? ' en ' + a.location : '') +
        '. Gasto fijo diario de ' + money(dailyClp) + '. Horario de lunes a viernes, de 08:00 a 18:00.',
      animation: 'blueprint',
      execute: async () => {
        const p = await api.createProject({ ...fields, siteFixedDailyClp: dailyClp });
        return success('Obra creada · ' + site(p), path(p));
      },
    };
  }, local.createProject),

  tool('edit_project', 'Cambiar nombre o gasto fijo diario en CLP de una obra existente.', z.object({
    project, name: name.optional(), dailyClp: dailyClp.optional(),
  }), async (ctx, a) => {
    management(ctx.user);
    const p = ctx.project(a.project);
    const changes = { name: a.name ?? p.name, siteFixedDailyClp: a.dailyClp ?? p.siteFixedDailyClp };
    if (changes.name === p.name && changes.siteFixedDailyClp === p.siteFixedDailyClp) noChanges();
    return {
      text: 'Editar ' + site(p) + '.\nNombre · ' + changes.name + '\nGasto fijo diario · ' + money(changes.siteFixedDailyClp) +
        '\nSe conservan los valores de los planes publicados.',
      execute: async () => {
        await api.updateProject(p.id, changes, p.updatedAt);
        return success('Obra actualizada · ' + changes.name, path(p));
      },
    };
  }, local.editProject),

  tool('set_working_hours', 'Cambiar jornada para automatizaciones, horas HH:MM, días, zona horaria o lista de feriados AAAA-MM-DD.', workingHours, async (ctx, { project, ...changes }) => {
    management(ctx.user);
    const p = ctx.project(project);
    if (!Object.values(changes).some(v => v !== undefined)) noChanges();
    const next = { ...defaultShift, ...p.workingHoursJson, ...changes };
    if (next.start === next.end || new Set(next.days).size !== next.days.length) {
      throw new Error('Verifica que las horas de inicio y fin sean distintas y que no se repitan días.');
    }
    return {
      text: 'Cambiar la jornada de ' + site(p) + '.\n' + shift(next) +
        (changes.holidays?.length === 0 ? '\nSe eliminarán todos los feriados.' : '') +
        '\nEsto modifica las gestiones automáticas. La Gantt conserva los días corridos.',
      execute: async () => {
        await api.updateWorkingHours(p.id, changes, p.updatedAt);
        return success('Jornada actualizada · ' + site(p), path(p));
      },
    };
  }, local.hours),

  tool('add_building', 'Agregar un edificio con nombre, código y número de pisos a una obra.', z.object({
    project, code, name: buildingName, floors,
  }), async (ctx, { project, ...b }) => {
    management(ctx.user);
    const p = ctx.project(project);
    return {
      text: 'Agregar ' + b.name + ' (' + b.code + '), de ' + b.floors + ' pisos, a ' + site(p) + '.',
      animation: 'hammer',
      execute: async () => {
        await api.addBuilding(p.id, b);
        return success('Edificio agregado · ' + b.name, path(p));
      },
    };
  }, local.addBuilding),

  tool('edit_building', 'Editar un edificio identificado por su código o nombre actual. Indicar solo los campos que cambian.', z.object({
    project, building: reference, code: code.optional(), name: buildingName.optional(), floors: floors.optional(),
  }), async (ctx, a) => {
    management(ctx.user);
    const p = ctx.project(a.project);
    const old = buildingFor(p, a.building);
    const b = { code: a.code ?? old.code, name: a.name ?? old.name, floors: a.floors ?? old.floors };
    if (b.name === old.name && b.code === old.code && b.floors === old.floors) noChanges();
    return {
      text: 'Editar ' + old.name + ' (' + old.code + ') en ' + site(p) + '.\nResultado · ' + b.name + ' (' + b.code + '), ' + b.floors + ' pisos.',
      execute: async () => {
        await api.updateBuilding(p.id, old.id, b, old.updatedAt);
        return success('Edificio actualizado · ' + b.name, path(p));
      },
    };
  }, local.editBuilding),

  tool('delete_building', 'Eliminar de forma irreversible un edificio de una obra.', z.object({
    project, building: reference,
  }), async (ctx, a) => {
    management(ctx.user);
    const p = ctx.project(a.project);
    const b = buildingFor(p, a.building);
    return {
      text: 'Eliminar ' + b.name + ' (' + b.code + ') de ' + site(p) + '. No se puede deshacer. Se conservan el presupuesto y la bodega.',
      animation: 'alert',
      execute: async () => {
        await api.deleteBuilding(p.id, b.id, b.updatedAt);
        return success('Edificio eliminado · ' + b.name, path(p));
      },
    };
  }, local.deleteBuilding),
];

function receipt(p: ProjectItem, n: number, item: { id?: string; sku: string; name: string; unit: string }) {
  const key = crypto.randomUUID();
  const material = item.id ? { kind: 'existing' as const, resourceId: item.id }
    : { kind: 'new' as const, sku: item.sku, name: item.name, unit: item.unit };
  return {
    text: (item.id ? 'Registrar entrada de ' : 'Crear material y registrar entrada de ') +
      measure(n, item.unit) + ' de ' + item.name + ' (' + item.sku + ') en la bodega de ' + site(p) + '.' +
      (p.erpReadOnly ? ' La conciliación con el ERP quedará pendiente.' : ''),
    animation: 'write',
    execute: async () => {
      const saved = await warehouseWrite(api.receiveMaterial(p.id, { quantity: n, material }, key));
      return success('Entrada registrada · ' + saved.folio + ' · ' + site(p), path(p));
    },
  };
}

const supplyTools: Tool[] = [
  tool('receive_material', 'Registrar entrada en la bodega local de material existente por nombre o SKU.', z.object({
    project, material: reference, quantity, unit: reference.optional(),
  }), async (ctx, a) => {
    const p = ctx.project(a.project);
    requirePermission(!!p.warehouse?.receive);
    const item = materialFor(p, a.material);
    checkQuantity(item.unit, a.quantity, a.unit);
    return receipt(p, a.quantity, item);
  }, local.receive),

  tool('add_material', 'Crear material nuevo en el catálogo con SKU, unidad y cantidad inicial en bodega.', z.object({
    project, sku: reference.max(40).toUpperCase(), name, unit: reference.max(24), quantity,
  }), async (ctx, { project, quantity, ...item }) => {
    const p = ctx.project(project);
    requirePermission(!!p.warehouse?.receive && !!p.warehouse.catalog);
    checkQuantity(item.unit, quantity);
    if (p.resources?.some(m => m.sku.toUpperCase() === item.sku)) throw new Error('Ese SKU ya existe. Solicita una entrada del material existente.');
    return receipt(p, quantity, item);
  }, local.addMaterial),

  tool('warehouse_requests', 'Consultar solicitudes y entregas internas de bodega por folio, frente, SKU o material.', z.object({
    project, search: reference.optional(), pendingOnly: z.boolean().optional(),
  }), async (ctx, a) => {
    const p = ctx.project(a.project);
    requirePermission(!!p.warehouse?.read);
    const rows = await api.internalDispatches(p.id, ctx.signal);
    const items = new Map(p.resources?.map(m => [m.id, m]));
    return report(site(p) + ' · Despachos internos', rows.filter(r => !a.pendingOnly || r.remainingQty > 0).map(r => {
      const item = items.get(r.resourceId);
      return r.folio + ' · ' + r.front + ' · ' + (item ? item.sku + ' ' + item.name : r.unit) +
        ' · entregado ' + measure(r.fulfilledQty, r.unit) + ', pendiente ' + measure(r.remainingQty, r.unit);
    }), path(p), a.search);
  }, local.requests),

  tool('request_material', 'Solicitar a la bodega local un material para un frente. Sin contacto con el proveedor.', z.object({
    project, material: reference, quantity, unit: reference.optional(), front: reference.min(2).max(120),
  }), async (ctx, a) => {
    const p = ctx.project(a.project);
    requirePermission(!!p.warehouse?.request);
    const item = materialFor(p, a.material);
    checkQuantity(item.unit, a.quantity, a.unit);
    const data = { idempotencyKey: crypto.randomUUID(), resourceId: item.id, unit: item.unit, quantity: a.quantity, front: a.front };
    return {
      text: 'Solicitar a la bodega de ' + site(p) + ' ' + measure(a.quantity, item.unit) + ' de ' +
        item.name + ' (' + item.sku + ') para ' + a.front + '. No se descontará stock hasta la entrega.',
      execute: async () => {
        const saved = await warehouseWrite(api.requestFromWarehouse(p.id, data));
        return success('Solicitud interna registrada · ' + saved.folio, path(p));
      },
    };
  }, local.requestMaterial),

  tool('issue_material', 'Entregar material de una solicitud interna pendiente identificada por folio o frente. Descuenta stock.', z.object({
    project, request: reference, quantity, unit: reference.optional(),
  }), async (ctx, a) => {
    const p = ctx.project(a.project);
    requirePermission(!!p.warehouse?.fulfill);
    const requests = await api.internalDispatches(p.id, ctx.signal);
    const row = findOne(requests.filter(r => r.remainingQty > 0), a.request, r => [r.folio, r.front, r.id], 'solicitud pendiente');
    const item = materialFor(p, row.resourceId);
    checkQuantity(row.unit, a.quantity, a.unit);
    if (a.quantity > row.remainingQty) throw new Error('Quedan pendientes ' + measure(row.remainingQty, row.unit) + ' en ' + row.folio + '.');
    const data = { idempotencyKey: crypto.randomUUID(), unit: row.unit, version: row.version, quantity: a.quantity };
    return {
      text: 'Entregar y descontar de la bodega de ' + site(p) + ' ' + measure(a.quantity, row.unit) + ' de ' +
        item.name + ' (' + item.sku + ') para ' + row.front + ' · ' + row.folio + '.',
      execute: async () => {
        const saved = await warehouseWrite(api.issueMaterial(p.id, row.id, data));
        return success('Entrega registrada · ' + saved.folio, path(p));
      },
    };
  }, local.issue),

  tool('request_dispatch', 'Solicitar todo el saldo de una OC. Solo registro interno salvo petición explícita de WhatsApp real o simulado.', z.object({
    project, order: reference.describe('Número de OC'), channel: z.enum(['internal', 'whatsapp', 'simulate']).optional(),
  }), async (ctx, a) => {
    management(ctx.user);
    const p = ctx.project(a.project);
    const order = findOne(p.purchaseOrders, a.order, o => [o.poNumber, o.id], 'orden de compra');
    const preview = await api.dispatchPreview(p.id, order.id);
    const notify = a.channel === 'whatsapp' || a.channel === 'simulate';
    const recipient = notify ? preview.recipient : undefined;
    if (notify && !recipient) throw new Error(preview.reason || 'No hay un contacto disponible para WhatsApp.');
    const wantsSimulation = a.channel === 'simulate' || /\b(simula\w*|prueba|sin enviar|sin envio)\b/.test(normalize(ctx.message ?? ''));
    if (wantsSimulation && recipient?.transportMode === 'real') throw new Error('WhatsApp está en modo real. Activa la simulación antes de continuar.');
    const mode = recipient?.transportMode === 'sim' ? 'Simular WhatsApp sin envío externo. La orden seguirá pendiente.'
      : 'Enviar WhatsApp real al proveedor y registrar la solicitud.';
    return {
      text: 'Solicitar despacho de ' + order.poNumber + ' para ' + site(p) + ' · ' + order.supplierName + ' · ' +
        measure(order.remainingQty, order.resource.unit) + ' de ' + order.resource.name + '.\n' +
        (recipient ? mode + '\n' + recipient.name + ' · +' + recipient.phone + '\n' + recipient.message :
          'Solo registro interno. No se enviará WhatsApp al proveedor.'),
      animation: 'alert',
      execute: async () => {
        const result = await warehouseWrite(api.requestDispatch(p.id, order.id, order.remainingQty, recipient),
          recipient ? 'la orden y WhatsApp' : 'la orden');
        const messages = {
          INTERNAL: 'Solicitud registrada sin envío externo.',
          PENDING: 'Solicitud registrada. WhatsApp en cola, aún sin confirmación de entrega.',
          SIMULATED: 'WhatsApp simulado. No se envió el mensaje y la orden sigue pendiente.',
          UNKNOWN: 'Envío sin confirmar. Revisa WhatsApp antes de volver a intentarlo.',
        };
        return { text: order.poNumber + ' · ' + messages[result.status], path: path(p), animation: result.status === 'UNKNOWN' ? 'alert' : 'success' };
      },
    };
  }, local.dispatch),

  tool('inspect_erp', 'Consultar el ERP conectado en vivo o comparar plan semanal adjunto (CSV/XLSX). Filtro por SKU, OC, partida o material.', z.object({
    project, search: reference.optional(), comparePlan: z.boolean().optional(),
  }), async (ctx, a) => {
    management(ctx.user);
    const connected = ctx.projects.filter(p => p.erpName);
    const plainLookup = /(?:^|\s)erp[.!?]*$/.test(normalize(ctx.message ?? '')) && !ctx.file;
    const p = !a.project && !ctx.current && connected.length === 1 && plainLookup ? connected[0] : ctx.project(a.project);
    if (!p.erpName) throw new Error('Esta obra no tiene un ERP conectado para tu cuenta.');
    if (a.comparePlan && !ctx.file) throw new Error('Adjunta el plan semanal en CSV o XLSX para calcular faltantes.');
    const file = a.comparePlan === false ? null : ctx.file ?? null;
    if (file && (!/\.(csv|xlsx)$/i.test(file.name) || file.size > 5 * 1024 * 1024)) throw new Error('Elige un CSV o XLSX de hasta 5 MiB.');
    const data = await api.erpPreview(p.id, file, ctx.signal);
    const rows = [
      ...data.shortages?.map(s => s.wbsCode + ' · ' + s.materialName + ' · faltan ' + measure(s.shortageQty, s.unit) +
        ' de ' + measure(s.requiredQty, s.unit) + ' · disponibles ' + measure(s.availableQty, s.unit) + (s.poNumber ? ' · ' + s.poNumber : '')) ?? [],
      ...data.unmatched?.map(s => s.wbsCode + ' · ' + s.materialName + ' sin datos de bodega') ?? [],
      ...data.items.map(m => m.sku + ' · ' + m.name + ' · disponibles ' + measure(m.availableQty, m.unit)),
      ...data.orders.map(o => o.poNumber + ' · ' + o.supplierName + ' · ' + o.sku + ' · pedido ' + number.format(o.orderedQty) +
        ', recibido ' + number.format(o.receivedQty) + ', saldo ' + number.format(o.remainingQty)),
      ...data.units?.map(u => u.code + ' · ' + u.buildingCode + ' · piso ' + u.floor + ' · ' + u.sku) ?? [],
    ];
    return report(site(p) + ' · ' + data.source + ' · ' + new Date(data.queriedAt).toLocaleString('es-CL') +
      (file && data.shortages ? '\n' + file.name + ' · ' + data.shortages.length + ' faltantes · ' + (data.unmatched?.length ?? 0) + ' sin verificar' : ''), rows, '/erp', a.search);
  }, local.erp),
];

const teamTools: Tool[] = [
  tool('list_users', 'Consultar equipo, usuarios, teléfonos, permisos y notificaciones. Filtrar por nombre, correo, obra o cargo.', z.object({
    search: reference.optional(), project,
  }), async (ctx, a) => {
    const p = a.project ? ctx.project(a.project) : undefined;
    const self = a.search && normalize(a.search) === 'yo';
    const users = ctx.users.filter(u => (!self || u.id === ctx.user.id) &&
      (!p || u.tenantRole !== 'MEMBER' || u.projectRoles.some(r => r.projectId === p.id)));
    if (self && !p && !users.length) {
      return { text: [ctx.user.fullName, TENANT_ROLE_TEXT[ctx.user.tenantRole],
        ...ctx.user.projectRoles.map(r => (r.projectCode ?? 'Obra') + ' · ' + PROJECT_ROLE_TEXT[r.role])].join('\n'),
        path: '/equipo', animation: 'inspect' };
    }
    return report(p ? 'Equipo · ' + site(p) : 'Equipo', users.map(u => {
      const roles = u.projectRoles.filter(r => !p || p.id === r.projectId)
        .map(r => (r.projectName ?? r.projectCode ?? ctx.projects.find(x => x.id === r.projectId)?.code ?? 'Obra') + ' · ' + PROJECT_ROLE_TEXT[r.role]);
      const rules = u.notificationRules?.filter(r => r.enabled).map(r => notification(r.eventType, r.channel));
      return [
        employee(u), u.phone, !u.isActive && 'Inactivo', TENANT_ROLE_TEXT[u.tenantRole],
        ...roles, rules?.length && 'Avisos · ' + rules.join(', '),
      ].filter(Boolean).join(' · ');
    }), '/equipo', self ? undefined : a.search);
  }, local.team),

  tool('create_user', 'Crear usuario del equipo. Nunca pedir contraseña en el chat. Obra y cargo opcionales, siempre juntos.', z.object({
    fullName: name.max(100), email: reference.email(), phone: phone.optional(),
    tenantRole: tenantRole.optional(), project, role: role.optional(),
  }), async (ctx, a) => {
    management(ctx.user);
    if (a.tenantRole === 'TENANT_ADMIN' || a.role === 'SITE_ADMIN') requirePermission(ctx.user.tenantRole === 'TENANT_ADMIN');
    if (a.project && !a.role) throw new Error('Indica qué cargo asignar en esa obra.');
    const p = a.role ? ctx.project(a.project) : undefined;
    const level = a.tenantRole ?? 'MEMBER';
    const assignments = p && a.role ? [{ projectId: p.id, role: a.role }] : [];
    return {
      text: 'Crear a ' + a.fullName + ' (' + a.email + ')' + (a.phone ? ' · ' + a.phone : '') +
        '.\n' + TENANT_ROLE_TEXT[level] + (level !== 'MEMBER' ? ' · acceso a todas las obras' : '') +
        (p && a.role ? '\n' + PROJECT_ROLE_TEXT[a.role] + ' en ' + site(p) : '\nSin cargos asignados.'),
      passwordRequired: true, secretLabel: 'Contraseña inicial (mínimo 8 caracteres)',
      execute: async password => {
        if (!password || password.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
        await api.createUser({
          fullName: a.fullName, email: a.email, phone: a.phone, password,
          tenantRole: level, projectAssignments: assignments,
        });
        return success('Usuario creado · ' + a.fullName, '/equipo');
      },
    };
  }, local.createUser),

  tool('update_user', 'Cambiar el nivel de constructora o el teléfono de un usuario identificado por correo o nombre. clearPhone borra el teléfono.', z.object({
    user: reference, tenantRole: tenantRole.optional(), phone: phone.optional(), clearPhone: z.boolean().optional(),
  }), async (ctx, a) => {
    requirePermission(ctx.user.tenantRole === 'TENANT_ADMIN');
    const u = targetFor(ctx.users, a.user);
    if (a.tenantRole) requirePermission(u.id !== ctx.user.id);
    if (a.phone && a.clearPhone) throw new Error('Indica si quieres cambiar el teléfono o borrarlo.');
    const nextPhone = a.clearPhone ? null : a.phone;
    if (!a.tenantRole && nextPhone === undefined) noChanges();
    const changes = [
      a.tenantRole && 'Nivel · ' + TENANT_ROLE_TEXT[u.tenantRole] + ' → ' + TENANT_ROLE_TEXT[a.tenantRole] +
        (a.tenantRole === 'MEMBER' ? ' (solo obras asignadas)' : ' (todas las obras)'),
      nextPhone !== undefined && 'Teléfono · ' + (u.phone || 'vacío') + ' → ' + (nextPhone || 'eliminar'),
    ];
    return {
      text: 'Actualizar a ' + employee(u) + '.\n' + changes.filter(Boolean).join('\n'),
      animation: 'alert',
      execute: async () => {
        await api.updateUserRoles(u.id, { expectedRolesVersion: u.rolesVersion, tenantRole: a.tenantRole, phone: nextPhone });
        return success('Perfil actualizado · ' + employee(u), '/equipo');
      },
    };
  }, local.updateUser),

  tool('assign_role', 'Agregar o quitar un cargo en una obra a un usuario por correo o nombre. replace sustituye todos sus cargos en esa obra.', z.object({
    user: reference, project, role, operation: z.enum(['add', 'remove', 'replace']),
  }), async (ctx, a) => {
    requirePermission(ctx.user.tenantRole === 'TENANT_ADMIN');
    const p = ctx.project(a.project);
    const u = targetFor(ctx.users, a.user);
    const original = u.projectRoles.map(({ projectId, role }) => ({ projectId, role }));
    const has = original.some(r => r.projectId === p.id && r.role === a.role);
    if (has && a.operation === 'add') throw new Error('Ya tiene ese cargo en la obra.');
    if (!has && a.operation === 'remove') throw new Error('No tiene ese cargo en la obra.');
    const assignments = original.filter(r => r.projectId !== p.id || (a.operation !== 'replace' && r.role !== a.role));
    if (a.operation !== 'remove') assignments.push({ projectId: p.id, role: a.role });
    const labels = (rows: typeof original) => rows.filter(r => r.projectId === p.id).map(r => PROJECT_ROLE_TEXT[r.role]).join(', ') || 'sin cargos';
    return {
      text: 'Cambiar cargos de ' + employee(u) + ' en ' + site(p) + '.\n' + labels(original) + ' → ' + labels(assignments) +
        '\nSe conservan el nivel de constructora y los cargos de otras obras.',
      animation: 'alert',
      execute: async () => {
        await api.updateUserRoles(u.id, { expectedRolesVersion: u.rolesVersion, projectAssignments: assignments });
        return success('Cargos actualizados · ' + employee(u) + ' · ' + site(p), '/equipo');
      },
    };
  }, local.assignRole),

  tool('set_notifications', 'Activar o desactivar avisos de seguridad, stock, atrasos o decisiones por usuario y canal.', z.object({
    user: reference, eventType: z.enum(['HSE_CRITICAL', 'STOCK_SHORTAGE', 'SCHEDULE_BLOCKER', 'DECISION_APPROVED']),
    channel: z.enum(['WHATSAPP', 'CALL']), enabled: z.boolean(),
  }), async (ctx, { user, ...rule }) => {
    management(ctx.user);
    const u = targetFor(ctx.users, user);
    return {
      text: (rule.enabled ? 'Activar' : 'Desactivar') + ' avisos de ' + notification(rule.eventType, rule.channel) +
        ' para ' + employee(u) + (u.phone ? ' · ' + u.phone : ' · sin teléfono registrado') + '.',
      execute: async () => {
        await api.updateUserNotifications(u.id, [rule]);
        return success('Notificaciones actualizadas · ' + employee(u), '/equipo');
      },
    };
  }, local.notifications),
];

export const operationsTools: Tool[] = [...projectTools, ...supplyTools, ...teamTools];
