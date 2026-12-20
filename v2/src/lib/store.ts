import fs from 'fs';
import path from 'path';
import { createDefaultRestrictionCatalog, ensureRestrictionCatalog } from './catalog';
import { createDefaultPlaybooks, ensurePlaybooks } from './playbooks';
import { encryptSecret } from './crypto';
import { saveProjectStateToPg } from './db';
import type { ProjectState } from './types';

const DATA_DIR = path.join(process.cwd(), 'data');
const STATE_PATH = path.join(DATA_DIR, 'state.json');

export function createInitialState(): ProjectState {
  const now = new Date().toISOString();

  return {
    project: {
      name: 'Conjunto Cordillera — Terminaciones Baño Piso 4',
      code: 'CORD-01',
      location: 'Santiago, Chile · Edificio Norte (Piso 4)',
      businessCenterId: 'CORD-01',
      warehouseCode: 'BOD-CORD',
      description:
        'Planificación a 3 semanas (Last Planner System) para liberación de restricciones antes del viernes, conectada en vivo a Cordillera ERP, WhatsApp Web y Twilio Voz.',
    },
    businessHours: {
      enabled: false,
      startHour: 8,
      endHour: 19,
      timezone: 'America/Santiago',
    },
    erpConfig: {
      url: process.env.ERP_URL || 'http://127.0.0.1:3910',
      client: process.env.ERP_CLIENT || 'destraba-demo',
      company: process.env.ERP_COMPANY || 'ANDES',
      user: process.env.ERP_USER || 'simulator',
      encryptedPassword: encryptSecret(process.env.ERP_PASSWORD || 'fixture-only'),
    },
    contacts: [
      {
        id: 'contact-claudio',
        name: 'Claudio',
        role: 'Jefe de proyecto',
        phone: '+569 21690787',
        category: 'jefe_proyecto',
        team: 'Jefatura',
        company: 'Constructora Cordillera',
      },
      {
        id: 'contact-miguel',
        name: 'Miguel',
        role: 'Proveedor de insumos',
        phone: '+569 67660816',
        category: 'proveedor',
        team: 'Proveedores',
        company: 'Distribuidora Andes',
      },
      {
        id: 'contact-cristopher',
        name: 'Cristopher',
        role: 'Obrero',
        phone: '+569 52507258',
        category: 'obrero',
        team: 'Cuadrilla Terreno',
        company: 'Constructora Cordillera',
      },
      {
        id: 'contact-pancho',
        name: 'Pancho',
        role: 'Bodeguero',
        phone: '+569 65003526',
        category: 'bodeguero',
        team: 'Bodega',
        company: 'Constructora Cordillera',
      },
    ],
    restrictionCatalog: createDefaultRestrictionCatalog(),
    playbooks: createDefaultPlaybooks(),
    safetyRecords: [
      {
        id: 'safety-cristopher',
        contactId: 'contact-cristopher',
        name: 'Cristopher',
        role: 'Obrero',
        contractOk: true,
        odiOk: true,
        eppOk: true,
        esmerilInductionOk: false,
        medicalExamExpiry: '2026-12-18',
        notes: 'Falta charla de inducción uso de esmeril angular y renovación de examen médico.',
      },
      {
        id: 'safety-pancho',
        contactId: 'contact-pancho',
        name: 'Pancho',
        role: 'Bodeguero',
        contractOk: true,
        odiOk: true,
        eppOk: true,
        esmerilInductionOk: true,
        medicalExamExpiry: '2027-08-30',
        notes: 'Documentación laboral y EPP al día.',
      },
      {
        id: 'safety-claudio',
        contactId: 'contact-claudio',
        name: 'Claudio',
        role: 'Jefe de proyecto',
        contractOk: true,
        odiOk: true,
        eppOk: true,
        esmerilInductionOk: true,
        medicalExamExpiry: '2027-11-15',
        notes: 'Documentación vigente.',
      },
    ],
    gantt: [
      {
        id: 'gantt-12',
        code: 'G-12',
        name: 'Tabiquería e Instalaciones Previas — Baño Piso 4',
        phase: 'Obra Previa',
        zone: 'Edificio Norte · Piso 4',
        startDate: '2026-12-06',
        endDate: '2026-12-19',
        progress: 100,
        status: 'completed',
      },
      {
        id: 'gantt-14',
        code: 'G-14',
        name: 'Instalación de Cerámica — Baño Piso 4',
        phase: 'Terminaciones Baño',
        zone: 'Edificio Norte · Piso 4',
        startDate: '2026-12-21',
        endDate: '2026-12-26',
        progress: 15,
        status: 'planned',
        isCriticalPath: true,
      },
      {
        id: 'gantt-15',
        code: 'G-15',
        name: 'Instalación de WC y Vanitorio — Baño Piso 4',
        phase: 'Terminaciones Baño',
        zone: 'Edificio Norte · Piso 4',
        startDate: '2026-12-28',
        endDate: '2027-01-03',
        progress: 0,
        status: 'planned',
        isCriticalPath: true,
      },
      {
        id: 'gantt-18',
        code: 'G-18',
        name: 'Instalación de Grifería, Sifón y Espejo — Baño Piso 4',
        phase: 'Terminaciones Baño',
        zone: 'Edificio Norte · Piso 4',
        startDate: '2027-01-04',
        endDate: '2027-01-09',
        progress: 0,
        status: 'planned',
        isCriticalPath: false,
      },
    ],
    learnedTemplates: [
      {
        id: 'tpl-partida-arq',
        taskKeyword: 'ceramica',
        label: 'Partida de arquitectura definida (por dónde parte la cerámica y color de fragüe)',
        category: 'arquitectura',
        createdAt: now,
      },
    ],
    lookahead: [
      {
        id: 'task-ceramica-p4',
        title: 'Instalación de Cerámica — Baño Piso 4',
        week: 1,
        zone: 'Edificio Norte · Baño Piso 4',
        plannedDate: '2026-12-21',
        assignedContactId: 'contact-cristopher',
        executionMode: 'casa',
        isCriticalPath: true,
        quantityNote: '24 m² cerámica muro/piso',
        ganttCode: 'G-14',
        ganttTaskId: 'gantt-14',
        ganttMatchStatus: 'matched',
        ganttMatchNote: 'Vinculada a Gantt G-14 (21 dic – 26 dic) · Ruta Crítica',
        automationId: 'auto-ceramica-p4',
        checklist: [
          {
            id: 'chk-cer-1',
            label: 'Cerámica y pegamento (24 m² en bodega)',
            category: 'material',
            status: 'ok',
            source: 'erp_stock',
            skuOrRef: 'BOD-CORD',
            detail: 'Verificado en bodega BOD-CORD: stock disponible para 24 m².',
            checkedAt: now,
            responsibleContactId: 'contact-pancho',
          },
          {
            id: 'chk-cer-2',
            label: 'Fragüe y separadores / niveladores',
            category: 'material',
            status: 'blocker',
            source: 'erp_oc',
            skuOrRef: 'OC-FRAG-01',
            detail: 'Sin stock suficiente en Cordillera ERP. Confirmar despacho con proveedor (Miguel).',
            checkedAt: now,
            responsibleContactId: 'contact-miguel',
          },
          {
            id: 'chk-cer-3',
            label: 'Esmeril angular / cortador de cerámica',
            category: 'herramienta',
            status: 'ok',
            source: 'erp_stock',
            skuOrRef: 'HER-TAL-01',
            detail: 'Herramienta registrada disponible en Cordillera ERP (BOD-CORD).',
            checkedAt: now,
            responsibleContactId: 'contact-pancho',
          },
          {
            id: 'chk-cer-4',
            label: 'Iluminación en el baño (focos de trabajo)',
            category: 'condicion',
            status: 'no_source',
            source: 'sin_fuente',
            detail: 'No existe fuente en el ERP para validar iluminación en el baño. Confirmar con Pancho (Bodeguero).',
            checkedAt: now,
            responsibleContactId: 'contact-pancho',
          },
          {
            id: 'chk-cer-5',
            label: 'Partida de arquitectura definida (inicio cerámica y color fragüe)',
            category: 'arquitectura',
            status: 'no_source',
            source: 'aprendizaje_ia',
            learnedFromUser: true,
            detail: 'Sugerida por aprendizaje previo: confirmar con Claudio (Jefe de proyecto) plano de partida antes del lunes.',
            checkedAt: now,
            responsibleContactId: 'contact-claudio',
          },
          {
            id: 'chk-cer-6',
            label: 'Prevención de riesgos: charla uso de esmeril angular y examen médico',
            category: 'prevencion',
            status: 'blocker',
            source: 'seguridad_laboral',
            detail: 'Cristopher (+569 52507258): falta charla de inducción esmeril angular y examen médico venció el 2026-12-18.',
            checkedAt: now,
            responsibleContactId: 'contact-cristopher',
          },
        ],
      },
      {
        id: 'task-wc-p4',
        title: 'Instalación WC y Vanitorio — Baño Piso 4',
        week: 2,
        zone: 'Edificio Norte · Baño Piso 4',
        plannedDate: '2026-12-28',
        assignedContactId: 'contact-cristopher',
        executionMode: 'casa',
        isCriticalPath: true,
        quantityNote: 'Unidad WC-401 + Vanitorio',
        ganttCode: 'G-15',
        ganttTaskId: 'gantt-15',
        ganttMatchStatus: 'matched',
        ganttMatchNote: 'Vinculada a Gantt G-15 (28 dic – 03 ene) · Ruta Crítica',
        checklist: [
          {
            id: 'chk-wc-1',
            label: 'Artefactos sanitarios WC (SAN-WC-01 / OC-412)',
            category: 'material',
            status: 'blocker',
            source: 'erp_oc',
            skuOrRef: 'SAN-WC-01',
            detail: 'Cordillera ERP: OC-412 parcial — requiere confirmar saldo con proveedor (Miguel).',
            checkedAt: now,
            responsibleContactId: 'contact-miguel',
          },
          {
            id: 'chk-wc-2',
            label: 'Mueble vanitorio, sellantes y flexibles',
            category: 'material',
            status: 'no_source',
            source: 'sin_fuente',
            detail: 'Sin registro en ERP. Confirmar recepción en bodega con Pancho.',
            checkedAt: now,
            responsibleContactId: 'contact-pancho',
          },
          {
            id: 'chk-wc-3',
            label: 'Prevención de riesgos y personal asignado (Cristopher)',
            category: 'prevencion',
            status: 'blocker',
            source: 'seguridad_laboral',
            detail: 'Verificar vigencia de documentación laboral de Cristopher.',
            checkedAt: now,
            responsibleContactId: 'contact-cristopher',
          },
        ],
      },
      {
        id: 'task-griferia-p4',
        title: 'Instalación Grifería, Sifón y Espejo — Baño Piso 4',
        week: 3,
        zone: 'Edificio Norte · Baño Piso 4',
        plannedDate: '2027-01-04',
        assignedContactId: 'contact-miguel',
        executionMode: 'subcontrato',
        isCriticalPath: false,
        quantityNote: 'Kit grifería + sifón + espejo',
        ganttCode: 'G-18',
        ganttTaskId: 'gantt-18',
        ganttMatchStatus: 'matched',
        ganttMatchNote: 'Vinculada a Gantt G-18 (04 ene – 09 ene)',
        checklist: [
          {
            id: 'chk-gri-1',
            label: 'Compromiso de subcontratista para lunes Semana 3',
            category: 'mano_obra',
            status: 'no_source',
            source: 'sin_fuente',
            detail: 'Ejecución por subcontrato (sin ERP). Confirmar por WhatsApp si llega el maestro el lunes.',
            checkedAt: now,
            responsibleContactId: 'contact-miguel',
          },
          {
            id: 'chk-gri-2',
            label: 'Grifería, sifón y espejo en bodega',
            category: 'material',
            status: 'ok',
            source: 'erp_stock',
            detail: 'Kit de terminaciones reservado en bodega BOD-CORD.',
            checkedAt: now,
            responsibleContactId: 'contact-pancho',
          },
          {
            id: 'chk-gri-3',
            label: 'Agua y presión habilitada para prueba de sifón',
            category: 'condicion',
            status: 'no_source',
            source: 'sin_fuente',
            detail: 'Confirmar condición en terreno antes del ingreso del subcontratista.',
            checkedAt: now,
            responsibleContactId: 'contact-claudio',
          },
        ],
      },
    ],
    automations: [
      {
        id: 'auto-ceramica-p4',
        taskId: 'task-ceramica-p4',
        taskTitle: 'Instalación de Cerámica — Baño Piso 4',
        ganttCode: 'G-14',
        week: 1,
        title: 'Liberar restricciones: Instalación de Cerámica — Baño Piso 4',
        triggerDescription:
          'Chequeo previo al viernes detectó restricciones abiertas: Iluminación (Sin fuente), Fragüe (ERP), Partida de arquitectura y Charla esmeril angular (Cristopher).',
        status: 'draft',
        autoUpdateChecklist: true,
        createdAt: now,
        updatedAt: now,
        steps: [
          {
            id: 'step-cer-1',
            order: 1,
            channel: 'WHATSAPP',
            contactId: 'contact-claudio',
            contactName: 'Claudio',
            contactRole: 'Jefe de proyecto',
            phone: '+569 21690787',
            conditionLabel: 'Paso 1 · Confirmar partida de arquitectura y color de fragüe',
            message:
              'Hola Claudio, te escribe Dextraba de obra Conjunto Cordillera. Para Instalación de Cerámica en Baño Piso 4 (24 m², inicio lunes 21 dic 08:00, Gantt G-14) necesitamos confirmar si ya está definida la partida de arquitectura (por dónde parte la cerámica) y el color de fragüe (2 sacos de 5 kg). ¿Nos confirmas para liberar esta restricción?',
            waitHours: 2,
            targetChecklistItemIds: ['chk-cer-5'],
            status: 'pending',
          },
          {
            id: 'step-cer-2',
            order: 2,
            channel: 'CALL',
            contactId: 'contact-miguel',
            contactName: 'Miguel',
            contactRole: 'Proveedor de insumos',
            phone: '+569 67660816',
            conditionLabel: 'Paso 2 · Llamada Twilio a proveedor por despacho de fragüe',
            message:
              'Hola Miguel, te llamamos de obra Conjunto Cordillera por la partida Instalación de Cerámica en Baño Piso 4 de 24 metros cuadrados. Necesitamos confirmar el despacho de 2 sacos de fragüe blanco y 2 bolsas de separadores niveladores antes del lunes 21 a las 8 de la mañana.',
            waitHours: 2,
            targetChecklistItemIds: ['chk-cer-2'],
            status: 'pending',
          },
          {
            id: 'step-cer-3',
            order: 3,
            channel: 'WHATSAPP',
            contactId: 'contact-cristopher',
            contactName: 'Cristopher',
            contactRole: 'Obrero',
            phone: '+569 52507258',
            conditionLabel: 'Paso 3 · Confirmar charla de esmeril angular y examen médico',
            message:
              'Hola Cristopher, te escribe Dextraba de obra Conjunto Cordillera. Para iniciar Instalación de Cerámica el lunes 21 dic 08:00 en Baño Piso 4 aparece pendiente tu charla de inducción de esmeril angular y renovación de examen médico. ¿Nos confirmas si queda regularizado antes del viernes?',
            waitHours: 2,
            targetChecklistItemIds: ['chk-cer-6'],
            status: 'pending',
          },
          {
            id: 'step-cer-4',
            order: 4,
            channel: 'CALL',
            contactId: 'contact-pancho',
            contactName: 'Pancho',
            contactRole: 'Bodeguero',
            phone: '+569 65003526',
            conditionLabel: 'Paso 4 · Llamada Twilio a bodega por focos de iluminación',
            message:
              'Hola Pancho, te llamamos de Dextraba para la partida Instalación de Cerámica en Baño Piso 4 el lunes a las 8 de la mañana. Como no tenemos dato en el ERP, ¿me confirmas si tienes disponibles 2 focos LED de iluminación en bodega?',
            waitHours: 2,
            targetChecklistItemIds: ['chk-cer-4'],
            status: 'pending',
          },
        ],
        logs: [
          {
            timestamp: now,
            text: 'Borrador creado automáticamente para liberar restricciones de Instalación de Cerámica antes del viernes.',
            tone: 'info',
          },
        ],
      },
    ],
  };
}

export function readState(): ProjectState {
  try {
    if (!fs.existsSync(STATE_PATH)) {
      const initial = createInitialState();
      writeState(initial);
      return initial;
    }
    const raw = fs.readFileSync(STATE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as ProjectState;
    if (!Array.isArray(parsed.learnedTemplates)) {
      parsed.learnedTemplates = [];
    }
    ensureRestrictionCatalog(parsed);
    ensurePlaybooks(parsed);
    return parsed;
  } catch {
    const initial = createInitialState();
    writeState(initial);
    return initial;
  }
}

export function writeState(state: ProjectState): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = `${STATE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf-8');
  fs.renameSync(tmpPath, STATE_PATH);
  // Mirror transactionally into PostgreSQL when available
  void saveProjectStateToPg(state, state.project.code.toLowerCase() || 'cord-01');
}

export function resetState(): ProjectState {
  const fresh = createInitialState();
  writeState(fresh);
  return fresh;
}
