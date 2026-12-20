import { z } from 'zod';
import { contactChannels } from '@shared/contact-phone';
import { api, type UpsertContactPayload, type ExternalContactItem } from '../lib/api';
import { findOne, tool, type Tool, type Context } from './tools';
import { canWrite, destination, labels, lines, list, ownedBy, recordProject, ref, scope, splitScope } from './communications-common';

const path = '/contactos';
const contactType = z.enum(['SUPPLIER', 'TRANSPORTER', 'SUBCONTRACTOR', 'EXTERNAL_FOREMAN',
  'MACHINERY_RENTAL', 'ITO', 'SPECIALIST', 'CLIENT_MANDANTE', 'UTILITY_PERMITS', 'HSE_EMERGENCY']);
const typeLabel: Record<string, string> = {
  SUPPLIER: 'Proveedor', TRANSPORTER: 'Transportista', SUBCONTRACTOR: 'Subcontratista',
  EXTERNAL_FOREMAN: 'Capataz', MACHINERY_RENTAL: 'Arriendo de maquinaria', ITO: 'Inspección técnica',
  SPECIALIST: 'Proyectista', CLIENT_MANDANTE: 'Mandante', UTILITY_PERMITS: 'Organismos y servicios',
  HSE_EMERGENCY: 'Emergencias HSE',
};
const fields = z.object({
  name: z.string().trim().min(2).max(120),
  company: z.string().trim().max(140).nullable().optional(),
  contactType: contactType.optional(),
  specialty: z.string().trim().max(160).nullable().optional(),
  roleLabel: z.string().trim().max(120).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.string().trim().email().nullable().optional(),
  preferredChannel: z.enum(['CALL', 'WHATSAPP', 'EMAIL']).optional(),
  slaMinutes: z.number().int().min(5).max(720).optional(),
  erpSupplierMatch: z.string().trim().max(140).nullable().optional(),
  agentNotes: z.string().trim().max(600).nullable().optional(),
});

function contactDetails(ctx: Context, c: UpsertContactPayload) {
  return lines(
    `${c.name} · ${c.company || 'Sin empresa'} · ${typeLabel[c.contactType] || c.contactType}`,
    c.projectId ? ctx.project(c.projectId).name : 'Toda la constructora',
    [c.roleLabel, c.specialty].filter(Boolean).join(' · '),
    [c.phone, c.email, c.preferredChannel, `${c.slaMinutes} min`].filter(Boolean).join(' · '),
    c.erpSupplierMatch && `Proveedor ERP · ${c.erpSupplierMatch}`,
    c.agentNotes,
  );
}

async function lookup(ctx: Context, name: string, project?: string | null) {
  const projectId = scope(ctx, project);
  const contacts = await api.listContacts({ projectId });
  return findOne(ownedBy(contacts, project === null ? null : projectId), name, labels, 'contacto');
}

function validateChannels(payload: Partial<UpsertContactPayload>) {
  const { phone, email, preferredChannel, phoneError, emailError } = contactChannels(payload);
  if (phoneError || emailError) throw new Error(phoneError || emailError!);
  return { phone, email, preferredChannel };
}

async function checkUnchanged(item: ExternalContactItem) {
  const current = (await api.listContacts()).find(c => c.id === item.id);
  if (!current || Object.keys(fields.shape).some(k =>
    item[k as keyof ExternalContactItem] !== current[k as keyof ExternalContactItem]) ||
    current.projectId !== item.projectId) throw new Error('El contacto cambió. Vuelve a consultar sus datos.');
}

function parseCreate(raw: string) {
  const { value, project } = splitScope(raw);
  const m = value.match(/^(?:crea|agrega|guarda|registra) (?:(?:un|al) )?(?:nuevo )?(contacto|proveedor|subcontratista) (.+?),? (?:(?:con|al) )?(?:tel[eé]fono|celular|correo|email|mail)?\s*(\+?\d[\d ()-]{7,19}|[^ ,]+@\S+)$/iu);
  if (!m) return;
  const type = m[1].toLowerCase() === 'subcontratista' ? 'SUBCONTRACTOR' : 'SUPPLIER';
  return { project, name: m[2], contactType: type, [m[3].includes('@') ? 'email' : 'phone']: m[3] };
}

export const contactTools: Tool[] = [
  tool('list_contacts', 'Buscar contactos externos y proveedores por texto, obra o tipo. Incluye canales, órdenes abiertas y gestiones.',
    z.object({ project: recordProject, search: ref.optional(), contactType: contactType.optional() }),
    async (ctx, args) => {
      const contacts = await api.listContacts({
        projectId: scope(ctx, args.project),
        search: args.search, contactType: args.contactType,
      });
      const matches = args.project === null ? ownedBy(contacts, null) : contacts;
      return { path, animation: 'inspect', text: list(matches.map(c => lines(
        contactDetails(ctx, c), c.activeMissionsCount ? `${c.activeMissionsCount} gestiones abiertas` : null,
        ...c.linkedOpenPos.map(po => `${po.projectName} · ${po.poNumber} · ${po.resourceName} · saldo ${po.remainingQty} ${po.unit}`),
      )), 'No encontré contactos con esos datos.') };
    },
    raw => {
      const m = raw.match(/^(?:(?:lista|ver|mu[eé]strame|busca|dame|muestra) (?:(?:los|mis|el) )?)?(contactos?|proveedores|directorio)(?: (.+))?$/iu);
      if (!m) return;
      const { value, project } = splitScope('x ' + (m[2] || ''));
      return { project, search: value.slice(2) || undefined, contactType: m[1].toLowerCase() === 'proveedores' ? 'SUPPLIER' : undefined };
    }),
  tool('create_contact', 'Agregar contacto al directorio. Requiere teléfono o correo. Para contacto global usa project null.',
    fields.extend({ project: destination }),
    (ctx, { project, ...args }) => {
      const projectId = project === null ? null : ctx.project(project).id;
      canWrite(ctx.user, projectId);
      const payload: UpsertContactPayload = {
        ...args, ...validateChannels(args), projectId,
        contactType: args.contactType ?? 'SUPPLIER', slaMinutes: args.slaMinutes ?? 30,
        erpSupplierMatch: args.erpSupplierMatch || args.company || null,
      };
      return {
        text: lines('Agregar al directorio', contactDetails(ctx, payload)), animation: 'write',
        execute: async () => {
          const saved = await api.createContact(payload);
          return { text: `Agregué a ${saved.name} al directorio.`, path };
        },
      };
    }, parseCreate),
  tool('update_contact', 'Editar un contacto existente. contact identifica al original, project acota la búsqueda y moveTo cambia su alcance. Solo incluye los cambios pedidos.',
    fields.partial().extend({ project: recordProject, contact: ref, moveTo: destination }),
    async (ctx, { contact, project, moveTo, ...changes }) => {
      const current = await lookup(ctx, contact, project);
      canWrite(ctx.user, current.projectId);
      const projectId = moveTo === undefined ? current.projectId : moveTo === null ? null : ctx.project(moveTo).id;
      canWrite(ctx.user, projectId);
      if (!Object.keys(changes).length && current.projectId === projectId) throw new Error('¿Qué dato del contacto quieres cambiar?');
      const channels = validateChannels({ ...current, ...changes });
      const patch = { ...changes, ...channels, projectId };
      return {
        text: lines('Contacto actual', contactDetails(ctx, current), 'Nuevos datos', contactDetails(ctx, { ...current, ...patch })),
        animation: 'write',
        execute: async () => {
          await checkUnchanged(current);
          const saved = await api.updateContact(current.id, patch);
          return { text: `Actualicé el contacto ${saved.name}.`, path };
        },
      };
    },
    raw => {
      const m = raw.match(/^(?:cambia|actualiza|modifica) (?:el )?(tel[eé]fono|correo) (?:de|del contacto) (.+?) (?:a|por) (.+)$/iu);
      return m ? { contact: m[2], [m[1].toLowerCase() === 'correo' ? 'email' : 'phone']: m[3] } : undefined;
    }),
  tool('delete_contact', 'Quitar un contacto del directorio.', z.object({ contact: ref, project: recordProject }),
    async (ctx, args) => {
      const current = await lookup(ctx, args.contact, args.project);
      canWrite(ctx.user, current.projectId);
      return {
        text: lines('Quitar del directorio', contactDetails(ctx, current), `Gestiones abiertas · ${current.activeMissionsCount}`),
        animation: 'alert',
        execute: async () => {
          await checkUnchanged(current);
          await api.deleteContact(current.id);
          return { text: `Quité a ${current.name} del directorio.`, path };
        },
      };
    },
    raw => {
      const m = raw.match(/^(?:elimina|quita|borra) (?:el |al )?contacto (.+)$/iu);
      if (m) {
        const { value, project } = splitScope(m[1]);
        return { project, contact: value };
      }
    }),
];
