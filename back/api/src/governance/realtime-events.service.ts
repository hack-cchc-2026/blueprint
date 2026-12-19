import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { getWaConfig } from '@destraba/shared';
import Redis from 'ioredis';
import { Observable, Subject, filter, map } from 'rxjs';

export interface DomainStreamEvent {
  id: string;
  tenantId: string;
  projectId?: string | null;
  type:
    | 'hse_alert'
    | 'constraint_created'
    | 'decision_resolved'
    | 'notifications_dispatched'
    | 'mission_updated';
  folio?: string;
  alertId?: string;
  status?: string;
  title: string;
  detail: string;
  projectName?: string;
  createdAt: string;
}

const HSE_KEYWORDS = [
  'peligro',
  'accidente',
  'caida',
  'caída',
  'derrumbe',
  'fuga',
  'incendio',
  'grua',
  'grúa',
  'arnes',
  'arnés',
  'baranda',
  'electrocucion',
  'electrocución',
  'herido',
  'lesion',
  'lesión',
  'emergencia',
  'riesgo vital',
  'hse',
  'inseguro',
];

export function detectHseCritical(text: string): boolean {
  const norm = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return HSE_KEYWORDS.some((kw) =>
    norm.includes(
      kw
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase(),
    ),
  );
}

export function detectBlockerSignal(text: string): boolean {
  const normalized = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // Whole words avoid turning “trabajo” or “preparado” into schedule changes.
  const signal = /\b(?:faltan?|atrasos?|retrasos?|detenid[oa]s?|bloquead[oa]s?|bloqueos?|sin stock|no llego|sin despacho|quiebre|parad[oa]s?|trabas?)\b/g;
  for (const match of normalized.matchAll(signal)) {
    const before = normalized.slice(0, match.index);
    if (!/\b(?:sin|ningun[oa]?|no(?: hay| esta| estamos| hubo| tenemos| se reportan?)?)\s+$/.test(before)) return true;
  }
  return false;
}

// A report can affect CPM only if there is one explicit task and one credible delay.
// Bare single letters and numbers appear too often in ordinary messages.
export function reportedDelay<T extends { wbsCode: string }>(text: string, tasks: T[]) {
  if (!detectBlockerSignal(text) || /[?¿]/.test(text)) return null;
  const days = Array.from(text.matchAll(/(?<![.,\d-])(\d+)\s*d[ií]as?\b/gi), m => Number(m[1]));
  if (days.length !== 1 || days[0] < 1 || days[0] > 365) return null;
  const tokens = text.toUpperCase().match(/[A-Z0-9]+(?:[._-][A-Z0-9]+)*/g) ?? [];
  const matches = tasks.filter(({ wbsCode }) => {
    const code = wbsCode.toUpperCase();
    return tokens.some((token, i) => token === code &&
      ((code.length > 1 && /[A-Z]/.test(code)) || ['WBS', 'PARTIDA', 'TAREA', 'TASK'].includes(tokens[i-1])));
  });
  return matches.length === 1 ? { task: matches[0], slipDays: days[0] } : null;
}

@Injectable()
export class RealtimeEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly subject = new Subject<DomainStreamEvent>();
  private readonly replica = randomUUID();
  private readonly log = new Logger(RealtimeEventsService.name);
  private readonly channel = 'destraba:hse:' + getWaConfig().clientId;
  private publisher?: Redis;
  private receiver?: Redis;

  async onModuleInit() {
    this.publisher = new Redis(getWaConfig().redisUrl, { enableOfflineQueue: false, maxRetriesPerRequest: 1 });
    this.receiver = this.publisher.duplicate({ enableOfflineQueue: true });
    const unavailable = () => this.log.warn('Sin sincronización HSE entre réplicas. La consulta persistente sigue disponible.');
    this.publisher.on('error', unavailable);
    this.receiver.on('error', unavailable);
    this.receiver.on('message', (channel, raw) => {
      if (channel !== this.channel) return;
      try {
        const { sender, event } = JSON.parse(raw);
        if (sender !== this.replica && event?.type === 'hse_alert' && event.tenantId) {
          this.subject.next(event);
        }
      } catch {
        this.log.warn('Evento HSE no válido en Redis.');
      }
    });
    await this.receiver.subscribe(this.channel).catch(unavailable);
  }

  onModuleDestroy() {
    this.receiver?.disconnect();
    this.publisher?.disconnect();
    this.subject.complete();
  }

  emit(event: Omit<DomainStreamEvent, 'id' | 'createdAt'>): DomainStreamEvent {
    const full = { ...event, id: randomUUID(), createdAt: new Date().toISOString() };
    this.subject.next(full);
    if (event.type === 'hse_alert') {
      void this.publisher?.publish(this.channel, JSON.stringify({ sender: this.replica, event: full }))
        .catch(() => this.log.warn('No se pudo distribuir el evento HSE entre réplicas.'));
    }
    return full;
  }

  streamForTenant(tenantId: string): Observable<{ data: DomainStreamEvent }> {
    return this.subject.asObservable().pipe(
      filter((evt) => evt.tenantId === tenantId),
      map((evt) => ({ data: evt })),
    );
  }
}
