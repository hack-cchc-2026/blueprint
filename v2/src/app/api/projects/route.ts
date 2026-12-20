import fs from 'fs';
import path from 'path';
import { NextResponse } from 'next/server';
import { recordAudit } from '@/lib/db';
import { readState, writeState } from '@/lib/store';
import type { ProjectState } from '@/lib/types';

const PROJECTS_DIR = path.join(process.cwd(), 'data', 'projects');

interface ProjectSummary {
  id: string;
  name: string;
  code: string;
  location: string;
  tasksCount: number;
  active: boolean;
}

function projectSlug(code: string): string {
  return (code || 'obra')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'obra';
}

function snapshotCurrentProject(state: ProjectState) {
  fs.mkdirSync(PROJECTS_DIR, { recursive: true });
  const slug = projectSlug(state.project.code);
  fs.writeFileSync(
    path.join(PROJECTS_DIR, `${slug}.json`),
    JSON.stringify(state, null, 2),
    'utf-8',
  );
}

function listAllProjects(activeCode: string): ProjectSummary[] {
  fs.mkdirSync(PROJECTS_DIR, { recursive: true });
  const activeSlug = projectSlug(activeCode);
  const files = fs.readdirSync(PROJECTS_DIR).filter((f) => f.endsWith('.json'));
  const summaries: ProjectSummary[] = [];

  for (const file of files) {
    try {
      const raw = JSON.parse(
        fs.readFileSync(path.join(PROJECTS_DIR, file), 'utf-8'),
      ) as ProjectState;
      const slug = file.replace(/\.json$/, '');
      summaries.push({
        id: slug,
        name: raw.project.name,
        code: raw.project.code,
        location: raw.project.location,
        tasksCount: raw.lookahead.length,
        active: slug === activeSlug,
      });
    } catch {
      // ignore corrupted file
    }
  }
  return summaries;
}

export async function GET() {
  const current = readState();
  snapshotCurrentProject(current);
  return NextResponse.json({
    activeId: projectSlug(current.project.code),
    projects: listAllProjects(current.project.code),
  });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    action?: 'create' | 'switch';
    id?: string;
    name?: string;
    code?: string;
    location?: string;
    warehouseCode?: string;
  };

  const current = readState();
  snapshotCurrentProject(current);

  if (body.action === 'switch' && body.id) {
    const targetPath = path.join(PROJECTS_DIR, `${projectSlug(body.id)}.json`);
    if (!fs.existsSync(targetPath)) {
      return NextResponse.json({ error: 'Obra no encontrada.' }, { status: 404 });
    }
    const targetState = JSON.parse(fs.readFileSync(targetPath, 'utf-8')) as ProjectState;
    writeState(targetState);
    await recordAudit('user', 'projects.switch', `Cambio a obra ${targetState.project.name}`);
    return NextResponse.json({
      ok: true,
      state: targetState,
      projects: listAllProjects(targetState.project.code),
    });
  }

  // Create a brand-new blank project (0 hardcoded tasks/Gantt — ready for fresh Excel onboarding!)
  const name = String(body.name || '').trim() || `Nueva Obra ${Date.now().toString().slice(-3)}`;
  const code =
    String(body.code || '')
      .trim()
      .toUpperCase() || `OBRA-${Date.now().toString().slice(-3)}`;
  const location = String(body.location || '').trim() || 'Santiago, Chile';
  const warehouseCode = String(body.warehouseCode || '').trim() || 'BOD-01';

  const blankState: ProjectState = {
    project: {
      name,
      code,
      location,
      businessCenterId: code,
      warehouseCode,
      description: 'Nueva obra creada desde cero. Sube tu Carta Gantt y Planificación semanal.',
    },
    businessHours: current.businessHours || {
      enabled: false,
      startHour: 8,
      endHour: 19,
      timezone: 'America/Santiago',
    },
    erpConfig: current.erpConfig,
    contacts: [],
    safetyRecords: [],
    gantt: [],
    lookahead: [],
    automations: [],
    learnedTemplates: current.learnedTemplates || [],
  };

  snapshotCurrentProject(blankState);
  writeState(blankState);
  await recordAudit('user', 'projects.create', `Nueva obra creada: ${name} (${code})`);

  return NextResponse.json({
    ok: true,
    state: blankState,
    projects: listAllProjects(blankState.project.code),
  });
}
