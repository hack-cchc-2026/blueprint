import { NextResponse } from 'next/server';
import { recordAudit } from '@/lib/db';
import { fetchErpSnapshot } from '@/lib/erp';
import { ensurePlaybooks, generatePlaybookWithAI } from '@/lib/playbooks';
import { readState, writeState } from '@/lib/store';

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { name?: string };
  const name = String(body.name || '').trim();
  if (!name) {
    return NextResponse.json(
      { error: 'Ingresa el nombre de la partida (ej: Pintura interior, Cielo falso).' },
      { status: 400 },
    );
  }

  const state = readState();
  const erp = await fetchErpSnapshot(state.project.businessCenterId);
  const { playbook, usedAi } = await generatePlaybookWithAI(name, erp);

  const playbooks = ensurePlaybooks(state);
  playbooks.unshift(playbook);
  writeState(state);

  await recordAudit(
    'ai',
    'playbooks.generate',
    `${playbook.name} (${playbook.requirements.length} requisitos, ${playbook.automationSteps.length} pasos · ${usedAi ? 'OpenAI' : 'fallback'})`,
  );

  return NextResponse.json({ ok: true, usedAi, playbook, state });
}
