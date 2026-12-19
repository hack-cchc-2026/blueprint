import { norteFixture } from '@shared/fixtures/norte';
import { simulate, type Scenario } from '@shared/finance/scenario';
import { budgetBalanceClp } from '@shared/finance/money';
import { day } from '@shared/planning/calendar';
import { schedule } from '@shared/planning/cpm';
import type { ScenarioInput } from '@shared/finance/contracts';
import type { AuthUser, ProjectItem } from '../lib/api';

const example = norteFixture();
const initial = schedule(example.input.current);
const slip = (part: Part, start: string) =>
  day(start) - day(initial.tasks.find(t => t.wbs === part)!.earlyStart);

export type Part = 'B' | 'C';
export const reports = {
  B: {
    name: 'Losa', source: 'R-016', slip: slip('B', example.steel.earliestStart!), cause: 'Falta de acero',
    text: 'Falta acero para la losa B del piso 3. Estimo 3 días de atraso.',
  },
  C: {
    name: 'Pintura', source: 'R-017', slip: slip('C', example.paint.earliestStart), cause: 'Falta de pintura',
    text: 'La pintura del piso 3 llega dos días después de lo previsto.',
  },
};
export type Option = { wbs: Part; recoverDays: number; costClp: string };
export const defaultOption: Option = {
  wbs: 'B', recoverDays: example.express.recoverDays, costClp: example.express.costClp,
};
export type Forecast = Extract<Scenario, { status: 'FORECAST' }>;
type Decision = { status: 'APPROVED' | 'REJECTED'; option: Option; result: Forecast };
type Entry = { id: string; name: string; roles: string[] };
type Task = { owner: string; status: 'OPEN'; title: string; due: string };

function accounts() {
  return ['Materiales', 'Subcontratos', 'Personal', 'Maquinaria propia', 'Otros de explotación',
    'Gastos generales', 'Otros de administración'].map((name, i) => {
    const values = i === 0
      ? { budgetClp: '20000000', committedClp: '18000000', spentClp: '0' }
      : { budgetClp: null, committedClp: null, spentClp: null };
    return { name, code: '0' + (i + 1), ...values, balance: budgetBalanceClp(values) };
  });
}

export interface ProjectView extends Entry {
  wbs: Part;
  scenario: Forecast | null;
  accounts: ReturnType<typeof accounts>;
  decision: Decision | null;
  task: Task | null;
}

export interface Client {
  portfolio(): ProjectView[];
  project(id: string, preview?: Part): ProjectView | undefined;
  review(id: string, wbs: Part): void;
  simulate(id: string, option: Option): Forecast;
  resolve(id: string, option: Option, status: Decision['status']): void;
  ask(id: string, question: string, preview?: Part): { text: string; source?: string };
  reset(): void;
}

function forecast(input: ScenarioInput): Forecast {
  const result = simulate(input);
  if (result.status !== 'FORECAST') throw new Error('La obra tiene una restricción sin fecha.');
  return result;
}

function inputs(part: Part) {
  const { input, steel, paint } = norteFixture();
  input.constraints = [part === 'B' ? steel : paint];
  return input;
}

export function pesos(clp: string) {
  const amount = BigInt(clp);
  return amount < 0n ? '-$' + (-amount).toLocaleString('es-CL') : '$' + amount.toLocaleString('es-CL');
}
export const days = (n: number) => n + (n === 1 ? ' día' : ' días');

// Only the two authorized Andes seed projects receive demo aliases. No real
// balances, project dates or purchase orders are changed by this adapter.
export class LocalClient implements Client {
  private entries: Entry[];
  private selected: Part = 'B';
  private decision: Decision | null = null;

  constructor(user: AuthUser, projects: ProjectItem[]) {
    this.entries = projects.flatMap(project => {
      const roles = user.projectRoles.filter(r => r.projectId === project.id).map(r => r.role);
      if (user.tenantRole === 'MEMBER' && !roles.length) return [];
      if (user.tenant.slug === 'andes') {
        if (project.code === 'CORD-01') return [{ id: 'norte', name: 'Torre Norte', roles }];
        if (project.code === 'PON-02') return [{ id: 'sur', name: 'Torre Sur', roles }];
      }
      if (user.tenant.slug === 'cordillera') {
        if (project.code === 'AROM-01') return [{ id: 'norte', name: project.name, roles }];
        if (project.code === 'BOLD-01') return [{ id: 'sur', name: project.name, roles }];
      }
      return [{ id: 'obra-' + project.id, name: project.name, roles }];
    });
  }

  private requirePlan(id: string) {
    const entry = this.entries.find(p => p.id === id);
    if (!entry || id !== 'norte') throw new Error('Plan no disponible.');
    return entry;
  }

  portfolio() {
    return this.entries.map(entry => this.project(entry.id)!).sort((a, b) => {
      const x = BigInt(a.scenario?.totalClp ?? '-1');
      const y = BigInt(b.scenario?.totalClp ?? '-1');
      return x === y ? a.name.localeCompare(b.name, 'es') : x > y ? -1 : 1;
    });
  }

  project(id: string, preview?: Part): ProjectView | undefined {
    const entry = this.entries.find(p => p.id === id);
    if (!entry) return;
    const empty = { ...entry, wbs: this.selected, decision: null, task: null, scenario: null, accounts: [] };
    if (id !== 'norte') return empty;
    const decision = this.decision;
    const wbs = decision?.option.wbs ?? preview ?? this.selected;
    const data = inputs(wbs);
    let task: Task | null = null;
    if (decision?.status === 'APPROVED') {
      const start = decision.result.forecast.tasks.find(t => t.wbs === wbs)!.earlyStart;
      data.current.version++;
      data.current.tasks.find(t => t.wbs === wbs)!.earliestStart = start;
      data.constraints[0].earliestStart = start;
      data.constraints[0].version++;
      data.approvedCosts.push({ decisionId: 'flete', version: 1, costClp: decision.option.costClp });
      task = { title: 'Coordinar flete expreso para ' + reports[wbs].name, owner: 'Adquisiciones', status: 'OPEN', due: start };
    }
    return { ...entry, wbs, decision, task, scenario: forecast(data), accounts: accounts() };
  }

  review(id: string, wbs: Part) {
    if (this.decision || !this.requirePlan(id).roles.includes('SITE_CHIEF')) throw new Error('Revisión no permitida.');
    this.selected = wbs;
  }

  simulate(id: string, option: Option) {
    this.requirePlan(id);
    const data = inputs(option.wbs);
    data.intervention = {
      constraintId: data.constraints[0].id, recoverDays: option.recoverDays, costClp: option.costClp,
    };
    return forecast(data);
  }

  resolve(id: string, option: Option, status: Decision['status']) {
    if (this.decision || !this.requirePlan(id).roles.includes('SITE_ADMIN')) throw new Error('Decisión no permitida.');
    this.decision = { option: { ...option }, status, result: this.simulate(id, option) };
  }

  ask(id: string, question: string, preview?: Part) {
    const view = this.project(id, preview);
    if (!view) throw new Error('Obra no disponible.');
    if (!view.scenario) return { text: 'Sin datos de planificación para esta obra.' };
    if (!/riesgo|atras|cost|cu[aá]nt|por qu[eé]|responsable|exposici[oó]n|plazo|tarea/i.test(question)) {
      return { text: 'Puedo explicar el atraso, el costo y quién está a cargo.' };
    }
    const { wbs, scenario } = view;
    const report = reports[wbs];
    const impact = scenario.delayDays
      ? 'La entrega se atrasa ' + days(scenario.delayDays) + '.'
      : 'La entrega se mantiene en la fecha base.';
    const assignment = view.task ? 'Adquisiciones debe coordinar el flete.' : 'Adquisiciones está a cargo.';
    return {
      text: `${view.name}, partida ${wbs} · ${report.name}. ${report.cause}. ${impact} Sobrecosto proyectado de ${pesos(scenario.totalClp)} CLP. ${assignment}`,
      source: report.source,
    };
  }

  reset() {
    this.decision = null;
    this.selected = 'B';
  }
}
