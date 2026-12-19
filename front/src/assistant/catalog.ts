import { z } from 'zod';
import { api } from '../lib/api';
import { communicationsTools } from './communications';
import { operationsTools } from './operations';
import { planningTools } from './planning';
import { tool, type Tool } from './tools';

const pages = {
  projects: ['Obras y Edificios', '/'],
  erp: ['Abastecimiento ERP', '/erp'],
  planning: ['Planificación', '/portafolio'],
  decisions: ['Trabas y Decisiones', '/trabas'],
  contacts: ['Contactos', '/contactos'],
  automations: ['Automatizaciones', '/automatizaciones'],
  whatsapp: ['WhatsApp', '/whatsapp'],
  calls: ['Llamadas', '/llamadas'],
  users: ['Equipo y permisos', '/equipo'],
  assistant: ['Consultas rápidas', '/consultas'],
} as const;
export type Section = keyof typeof pages;

const destinations: [Section, RegExp][] = [
  ['planning', /^(?:la )?(?:planificacion|gantt|portafolio|planes?|lookahead|planning)$/],
  ['decisions', /^(?:las )?(?:trabas(?: y decisiones)?|decisiones|bloqueos|urgencias|hse|decisions)$/],
  ['users', /^(?:el )?(?:equipo(?: y permisos)?|permisos|usuarios|team)$/],
  ['contacts', /^(?:los )?(?:contactos|proveedores|directorio|contacts)$/],
  ['automations', /^(?:las )?(?:automatizaciones|gestiones|reglas|automations)$/],
  ['whatsapp', /^(?:el )?(?:whatsapp|chats|mensajes)$/],
  ['calls', /^(?:las )?(?:llamadas|telefonia|calls)$/],
  ['erp', /^(?:el )?(?:abastecimiento(?: erp)?|erp)$/],
  ['assistant', /^(?:las )?(?:consultas(?: rapidas)?|asistente)$/],
  ['projects', /^(?:las )?(?:obras(?: y edificios)?|edificios|inicio|projects|home)$/],
];

const general: Tool[] = [
  tool(
    'select_project',
    'Seleccionar la obra de referencia de la conversación. Usa null para todas las obras.',
    z.object({ project: z.string().trim().min(1).nullable() }),
    (ctx, { project }) => {
      const p = project ? ctx.project(project) : undefined;
      return {
        text: p ? 'Obra de referencia · ' + p.name + ' (' + p.code + ')' : 'Consultaré todas tus obras.',
        selectedProject: p?.id ?? '',
        animation: 'nod',
      };
    },
    (_, text) => {
      const value = /^(?:selecciona|cambia a|trabajemos en|usa) (?:la )?(?:obra |proyecto )?(.+)$/.exec(text)?.[1];
      if (value && /^(?:todas (?:mis |las )?obras|el portafolio)$/.test(value)) return { project: null };
      if (value && /^(?:selecciona|cambia a|trabajemos en|usa) (?:la )?(?:obra|proyecto) /.test(text))
        return { project: value };
    },
  ),
  tool(
    'navigate',
    'Abrir una pantalla o ir a una obra o a su Gantt. No modifica datos.',
    z.object({
      section: z.enum(Object.keys(pages) as [Section, ...Section[]]),
      project: z.string().trim().min(1).optional(),
    }),
    (ctx, { section, project }) => {
      const [title, url] = pages[section];
      if (section === 'erp' && !ctx.projects.some((p) => p.erpName))
        throw new Error('No tienes obras con ERP disponible.');
      const p = project ? ctx.project(project) : undefined;
      const path = !p
        ? url
        : section === 'projects'
          ? '/#obra-' + p.id
          : section === 'planning'
            ? '/obras/' + p.id
            : url;
      return { text: title + (p ? ' · ' + p.name : ''), path, animation: 'point-left', navigate: true };
    },
    (_, text) => {
      const dest = /^(?:abre(?:me)?|abrir|ir a|llevame a|ve a|go to|open|navega a)\s+(.+)$/.exec(text)?.[1];
      if (!dest) return;
      const section = destinations.find(([, pattern]) => pattern.test(dest))?.[0];
      if (section) return { section };
      const site = /^(?:la |el )?(obra|gantt|planificacion)(?: de (?:la obra )?)?\s*(.+)$/.exec(dest);
      if (site) return { section: site[1] === 'obra' ? 'projects' : 'planning', project: site[2] };
    },
  ),
  tool(
    'assistant_status',
    'Consultar si el asistente de IA está configurado y qué modelo utiliza la aplicación.',
    z.object({}),
    async () => {
      const status = await api.aiStatus();
      return {
        text: status.configured ? 'Asistente activo · ' + status.model : 'Asistente sin configurar.',
        path: '/consultas',
        animation: 'inspect',
      };
    },
    (_, text) =>
      /^(?:estado del asistente|estado de la ia|que modelo (?:de ia )?(?:usas|utilizas)|esta activa la ia)$/.test(text)
        ? {}
        : undefined,
  ),
  tool(
    'ask',
    'Analizar riesgos, costos, dependencias, prioridades, materiales o consultas generales de obras. Sin cambios.',
    z.object({
      project: z.string().trim().min(1).optional(),
      portfolio: z.boolean().optional(),
    }),
    async (ctx, args) => {
      const p = args.project ? ctx.project(args.project) : args.portfolio ? undefined : ctx.current;
      const answer = await api.aiAsk(ctx.message!, p?.id);
      return {
        text: answer.answer,
        format: 'markdown',
        animation: 'speak',
        links: answer.citations?.map(({ label, path }) => ({ label, path })),
      };
    },
  ),
  tool(
    'classify',
    'Clasificar un reporte de terreno según 4M y riesgo de seguridad, sin publicar.',
    z.object({
      text: z.string().trim().min(2).max(2000),
    }),
    async (_, { text }) => {
      const { classification: c } = await api.aiClassify(text);
      return {
        text: [
          c.category4m.replaceAll('_', ' '),
          c.summary,
          c.suggestedAction,
          c.isHseCritical && 'Riesgo crítico. Este análisis no publica una alerta.',
        ]
          .filter(Boolean)
          .join('\n'),
        animation: c.isHseCritical ? 'alert' : 'inspect',
        path: '/consultas',
      };
    },
    (raw) => {
      const match = /^clasifica(?: el reporte| este reporte)?[ :]+(.+)/i.exec(raw);
      if (match) return { text: match[1] };
    },
  ),
  tool(
    'logout',
    'Cerrar mi sesión en la app.',
    z.object({}),
    (ctx) => ({
      text: 'Cerrar la sesión de ' + ctx.user.email + '. Se borrará esta conversación.',
      execute: async () => {
        await ctx.logout!();
        return { text: 'Sesión cerrada.' };
      },
    }),
    (_, text) => (/^(?:cerrar|cierra) (?:mi |la )?sesion$/.test(text) ? {} : undefined),
  ),
];
export const tools = [...general, ...operationsTools, ...planningTools, ...communicationsTools];
export const byName = new Map(tools.map((t) => [t.name, t]));
