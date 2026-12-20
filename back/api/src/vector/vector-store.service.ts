import { pilot } from '../automations/supply-pilot';
import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { createOpenAI } from '@ai-sdk/openai';
import { embed, embedMany } from 'ai';
import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type VectorSourceType =
  | 'COMPANY_PROFILE'
  | 'PROJECT'
  | 'BUDGET'
  | 'GANTT_TASK'
  | 'LOOKAHEAD_PLAN'
  | 'INVENTORY'
  | 'PURCHASE_ORDER'
  | 'CONTACT'
  | 'CONSTRAINT'
  | 'DECISION'
  | 'WHATSAPP'
  | 'VOICE_CALL'
  | 'AUTOMATION_RUN'
  | 'AGENT_MISSION'
  | 'SITE_EVENT'
  | 'AUDIT_LOG'
  | 'ASSISTANT_CHAT';

export interface VectorDocInput {
  tenantId: string;
  projectId?: string | null;
  sourceType: VectorSourceType;
  sourceId: string;
  title: string;
  content: string;
  metadata?: Record<string, unknown>;
}

export interface VectorSearchHit {
  id: string;
  tenantId: string;
  projectId: string | null;
  sourceType: string;
  sourceId: string;
  title: string;
  content: string;
  metadata: Record<string, unknown> | null;
  similarity: number;
  updatedAt: string;
}

export interface VectorSyncResult {
  tenantId: string;
  indexed: number;
  bySourceType: Record<string, number>;
  embeddingModel: string;
  durationMs: number;
}

const VECTOR_DIM = 1536;
const MAX_CONTENT_CHARS = 6000;

@Injectable()
export class VectorStoreService {
  private readonly logger = new Logger(VectorStoreService.name);

  constructor(private readonly prisma: PrismaService) {}

  private getEmbeddingModelName(): string {
    return process.env.OPENAI_EMBEDDING_MODEL?.trim() || 'text-embedding-3-small';
  }

  private getOpenAiEmbeddingClient() {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) return null;
    const baseURL = process.env.OPENAI_BASE_URL?.trim() || undefined;
    const openai = createOpenAI({ apiKey, ...(baseURL ? { baseURL } : {}) });
    return openai.embedding(this.getEmbeddingModelName());
  }

  /**
   * Deterministic local 1536-dim normalized bag-of-trigrams/tokens projection
   * used as fallback when OPENAI_API_KEY is not set or temporarily unreachable.
   */
  private localFallbackEmbedding(text: string): number[] {
    const vec = new Float64Array(VECTOR_DIM);
    const normalized = text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const tokens = normalized.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
    const features: string[] = [];
    for (const token of tokens.slice(0, 600)) {
      features.push(`w:${token}`);
      if (token.length >= 4) {
        for (let i = 0; i <= token.length - 3 && i < 8; i++) {
          features.push(`g:${token.slice(i, i + 3)}`);
        }
      }
    }
    if (features.length === 0) features.push('w:empty');

    for (const feat of features) {
      const hash = crypto.createHash('sha256').update(feat).digest();
      const idx1 = hash.readUInt16BE(0) % VECTOR_DIM;
      const idx2 = hash.readUInt16BE(2) % VECTOR_DIM;
      const sign1 = (hash[4] & 1) === 0 ? 1 : -1;
      const sign2 = (hash[5] & 1) === 0 ? 1 : -1;
      vec[idx1] += sign1;
      vec[idx2] += sign2 * 0.5;
    }

    let norm = 0;
    for (let i = 0; i < VECTOR_DIM; i++) norm += vec[i] * vec[i];
    norm = Math.sqrt(norm) || 1;
    const result = new Array<number>(VECTOR_DIM);
    for (let i = 0; i < VECTOR_DIM; i++) {
      result[i] = Number((vec[i] / norm).toFixed(6));
    }
    return result;
  }

  private async embedTexts(texts: string[]): Promise<{ vectors: number[][]; model: string }> {
    if (!texts.length) return { vectors: [], model: this.getEmbeddingModelName() };
    const clipped = texts.map((t) => t.trim().slice(0, MAX_CONTENT_CHARS) || 'sin contenido');
    const client = this.getOpenAiEmbeddingClient();

    if (client) {
      try {
        if (clipped.length === 1) {
          const res = await embed({ model: client, value: clipped[0] });
          return { vectors: [res.embedding], model: this.getEmbeddingModelName() };
        }
        const vectors: number[][] = [];
        const batchSize = 48;
        for (let i = 0; i < clipped.length; i += batchSize) {
          const slice = clipped.slice(i, i + batchSize);
          const res = await embedMany({ model: client, values: slice });
          vectors.push(...res.embeddings);
        }
        return { vectors, model: this.getEmbeddingModelName() };
      } catch (err) {
        this.logger.warn(
          `OpenAI embeddings falló (${err instanceof Error ? err.message : String(err)}); usando fallback local 1536d.`,
        );
      }
    }

    return {
      vectors: clipped.map((t) => this.localFallbackEmbedding(t)),
      model: 'local-hash-1536',
    };
  }

  private toPgVectorLiteral(vec: number[]): string {
    return `[${vec.join(',')}]`;
  }

  async upsertDocument(doc: VectorDocInput): Promise<{ id: string; embeddingModel: string }> {
    const content = doc.content.trim().slice(0, MAX_CONTENT_CHARS);
    if (!content) return { id: '', embeddingModel: 'skipped' };

    const textForEmbedding = `${doc.title}\n${content}`;
    const { vectors, model } = await this.embedTexts([textForEmbedding]);
    const vecLiteral = this.toPgVectorLiteral(vectors[0]);
    const id = `vec_${crypto.randomBytes(10).toString('hex')}`;
    const metaJson = doc.metadata ? JSON.stringify(doc.metadata) : null;

    await this.prisma.$executeRaw`
      INSERT INTO "VectorDocument" (
        "id", "tenantId", "projectId", "sourceType", "sourceId",
        "title", "content", "metadataJson", "embeddingModel", "embedding",
        "createdAt", "updatedAt"
      )
      VALUES (
        ${id},
        ${doc.tenantId},
        ${doc.projectId ?? null},
        ${doc.sourceType},
        ${doc.sourceId},
        ${doc.title.slice(0, 240)},
        ${content},
        ${metaJson}::jsonb,
        ${model},
        ${vecLiteral}::vector,
        NOW(),
        NOW()
      )
      ON CONFLICT ("tenantId", "sourceType", "sourceId")
      DO UPDATE SET
        "projectId" = EXCLUDED."projectId",
        "title" = EXCLUDED."title",
        "content" = EXCLUDED."content",
        "metadataJson" = EXCLUDED."metadataJson",
        "embeddingModel" = EXCLUDED."embeddingModel",
        "embedding" = EXCLUDED."embedding",
        "updatedAt" = NOW()
    `;

    return { id, embeddingModel: model };
  }

  async upsertBatch(docs: VectorDocInput[]): Promise<{ count: number; embeddingModel: string }> {
    const valid = docs
      .map((d) => ({ ...d, content: d.content.trim().slice(0, MAX_CONTENT_CHARS) }))
      .filter((d) => d.content.length > 0);
    if (!valid.length) return { count: 0, embeddingModel: this.getEmbeddingModelName() };

    const { vectors, model } = await this.embedTexts(
      valid.map((d) => `${d.title}\n${d.content}`),
    );

    for (let i = 0; i < valid.length; i++) {
      const doc = valid[i];
      const vecLiteral = this.toPgVectorLiteral(vectors[i]);
      const id = `vec_${crypto.randomBytes(10).toString('hex')}`;
      const metaJson = doc.metadata ? JSON.stringify(doc.metadata) : null;

      await this.prisma.$executeRaw`
        INSERT INTO "VectorDocument" (
          "id", "tenantId", "projectId", "sourceType", "sourceId",
          "title", "content", "metadataJson", "embeddingModel", "embedding",
          "createdAt", "updatedAt"
        )
        VALUES (
          ${id},
          ${doc.tenantId},
          ${doc.projectId ?? null},
          ${doc.sourceType},
          ${doc.sourceId},
          ${doc.title.slice(0, 240)},
          ${doc.content},
          ${metaJson}::jsonb,
          ${model},
          ${vecLiteral}::vector,
          NOW(),
          NOW()
        )
        ON CONFLICT ("tenantId", "sourceType", "sourceId")
        DO UPDATE SET
          "projectId" = EXCLUDED."projectId",
          "title" = EXCLUDED."title",
          "content" = EXCLUDED."content",
          "metadataJson" = EXCLUDED."metadataJson",
          "embeddingModel" = EXCLUDED."embeddingModel",
          "embedding" = EXCLUDED."embedding",
          "updatedAt" = NOW()
      `;
    }

    return { count: valid.length, embeddingModel: model };
  }

  /**
   * Fire-and-forget live indexing helper: never throws into primary request flows.
   */
  indexSafe(doc: VectorDocInput): void {
    if (pilot()) return;
    void this.upsertDocument(doc).catch((err) => {
      this.logger.warn(
        `No se pudo indexar ${doc.sourceType}:${doc.sourceId} en base vectorial: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    });
  }

  async search(params: {
    tenantId: string;
    query: string;
    projectId?: string;
    allowedProjectIds?: string[] | null;
    sourceTypes?: string[];
    limit?: number;
  }): Promise<VectorSearchHit[]> {
    if (pilot()) return [];
    const limit = Math.min(Math.max(params.limit ?? 8, 1), 25);
    const { vectors } = await this.embedTexts([params.query]);
    if (!vectors.length) return [];
    const vecLiteral = this.toPgVectorLiteral(vectors[0]);

    const conditions: Prisma.Sql[] = [
      Prisma.sql`"tenantId" = ${params.tenantId}`,
      Prisma.sql`"embedding" IS NOT NULL`,
    ];

    if (params.projectId) {
      conditions.push(
        Prisma.sql`("projectId" = ${params.projectId} OR "projectId" IS NULL)`,
      );
    } else if (params.allowedProjectIds && params.allowedProjectIds.length > 0) {
      conditions.push(
        Prisma.sql`("projectId" IN (${Prisma.join(params.allowedProjectIds)}) OR "projectId" IS NULL)`,
      );
    }

    if (params.sourceTypes && params.sourceTypes.length > 0) {
      conditions.push(Prisma.sql`"sourceType" IN (${Prisma.join(params.sourceTypes)})`);
    }

    const whereClause = Prisma.join(conditions, ' AND ');

    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        tenantId: string;
        projectId: string | null;
        sourceType: string;
        sourceId: string;
        title: string;
        content: string;
        metadataJson: Record<string, unknown> | null;
        similarity: number;
        updatedAt: Date;
      }>
    >(Prisma.sql`
      SELECT
        "id",
        "tenantId",
        "projectId",
        "sourceType",
        "sourceId",
        "title",
        "content",
        "metadataJson",
        (1 - ("embedding" <=> ${vecLiteral}::vector))::float8 AS "similarity",
        "updatedAt"
      FROM "VectorDocument"
      WHERE ${whereClause}
      ORDER BY "embedding" <=> ${vecLiteral}::vector ASC
      LIMIT ${limit}
    `);

    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenantId,
      projectId: r.projectId,
      sourceType: r.sourceType,
      sourceId: r.sourceId,
      title: r.title,
      content: r.content,
      metadata: r.metadataJson,
      similarity: Number((r.similarity ?? 0).toFixed(4)),
      updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : String(r.updatedAt),
    }));
  }

  async getStats(tenantId: string, projectId?: string) {
    const whereClause = projectId
      ? Prisma.sql`"tenantId" = ${tenantId} AND ("projectId" = ${projectId} OR "projectId" IS NULL)`
      : Prisma.sql`"tenantId" = ${tenantId}`;

    const [grouped, latest] = await Promise.all([
      this.prisma.$queryRaw<Array<{ sourceType: string; count: bigint }>>(Prisma.sql`
        SELECT "sourceType", COUNT(*)::bigint AS "count"
        FROM "VectorDocument"
        WHERE ${whereClause}
        GROUP BY "sourceType"
        ORDER BY "count" DESC
      `),
      this.prisma.$queryRaw<
        Array<{ embeddingModel: string; updatedAt: Date }>
      >(Prisma.sql`
        SELECT "embeddingModel", "updatedAt"
        FROM "VectorDocument"
        WHERE ${whereClause}
        ORDER BY "updatedAt" DESC
        LIMIT 1
      `),
    ]);

    const bySourceType: Record<string, number> = {};
    let totalDocuments = 0;
    for (const row of grouped) {
      const c = Number(row.count);
      bySourceType[row.sourceType] = c;
      totalDocuments += c;
    }

    return {
      totalDocuments,
      bySourceType,
      embeddingModel: latest[0]?.embeddingModel || this.getEmbeddingModelName(),
      openAiConfigured: Boolean(process.env.OPENAI_API_KEY?.trim()),
      engine: 'pgvector (HNSW cosine · 1536d)',
      lastIndexedAt: latest[0]?.updatedAt
        ? latest[0].updatedAt.toISOString()
        : null,
    };
  }

  async listRecent(tenantId: string, projectId?: string, sourceType?: string, limit = 30) {
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const conditions: Prisma.Sql[] = [Prisma.sql`"tenantId" = ${tenantId}`];
    if (projectId) {
      conditions.push(Prisma.sql`("projectId" = ${projectId} OR "projectId" IS NULL)`);
    }
    if (sourceType) {
      conditions.push(Prisma.sql`"sourceType" = ${sourceType}`);
    }
    const whereClause = Prisma.join(conditions, ' AND ');

    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        projectId: string | null;
        sourceType: string;
        sourceId: string;
        title: string;
        content: string;
        metadataJson: Record<string, unknown> | null;
        embeddingModel: string;
        updatedAt: Date;
      }>
    >(Prisma.sql`
      SELECT "id", "projectId", "sourceType", "sourceId", "title", "content", "metadataJson", "embeddingModel", "updatedAt"
      FROM "VectorDocument"
      WHERE ${whereClause}
      ORDER BY "updatedAt" DESC
      LIMIT ${safeLimit}
    `);

    return rows.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      sourceType: r.sourceType,
      sourceId: r.sourceId,
      title: r.title,
      content: r.content,
      metadata: r.metadataJson,
      embeddingModel: r.embeddingModel,
      updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : String(r.updatedAt),
    }));
  }

  /**
   * Full tenant (or single-project) synchronization into pgvector.
   * Indexes company profile, projects, buildings, budgets, Gantt tasks, lookahead plans,
   * inventory, purchase orders, contacts, constraints, decisions, WhatsApp/site events,
   * automation runs, agent missions, call transcripts, and audit logs.
   */
  async syncTenant(tenantId: string, projectId?: string): Promise<VectorSyncResult> {
    if (pilot()) throw new ForbiddenException('La memoria vectorial está desactivada para el piloto privado.');
    const started = Date.now();
    const docs: VectorDocInput[] = [];

    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) {
      return {
        tenantId,
        indexed: 0,
        bySourceType: {},
        embeddingModel: this.getEmbeddingModelName(),
        durationMs: Date.now() - started,
      };
    }

    docs.push({
      tenantId,
      sourceType: 'COMPANY_PROFILE',
      sourceId: tenant.id,
      title: `Constructora ${tenant.name}`,
      content: [
        `Empresa constructora: ${tenant.name} (código ${tenant.slug}).`,
        tenant.rut ? `RUT: ${tenant.rut}.` : '',
        `Moneda por defecto: ${tenant.defaultCurrency}.`,
        `Gasto fijo corporativo mensual (RRHH oficina central): $${tenant.corporateFixedHrMonthlyClp.toLocaleString('es-CL')} CLP.`,
      ]
        .filter(Boolean)
        .join(' '),
      metadata: { slug: tenant.slug, rut: tenant.rut },
    });

    const projectWhere = projectId ? { tenantId, id: projectId } : { tenantId };
    const [
      projects,
      contacts,
      constraints,
      decisions,
      siteEvents,
      automationRuns,
      missions,
      lookaheadPlans,
      auditLogs,
    ] = await Promise.all([
      this.prisma.project.findMany({
        where: projectWhere,
        include: {
          buildings: true,
          budgetAccounts: true,
          stocks: { include: { resource: true } },
          purchaseOrders: { include: { resource: true } },
          planVersions: {
            where: { isActive: true },
            include: { tasks: true },
          },
        },
      }),
      this.prisma.externalContact.findMany({
        where: projectId ? { tenantId, OR: [{ projectId }, { projectId: null }] } : { tenantId },
        take: 150,
      }),
      this.prisma.planningConstraint.findMany({
        where: projectWhere,
        take: 150,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.planningDecision.findMany({
        where: projectWhere,
        take: 150,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.siteEvent.findMany({
        where: projectId ? { tenantId, OR: [{ projectId }, { projectId: null }] } : { tenantId },
        take: 250,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.automationRun.findMany({
        where: projectId ? { tenantId, OR: [{ projectId }, { projectId: null }] } : { tenantId },
        include: { rule: { select: { name: true } } },
        take: 150,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.agentMission.findMany({
        where: projectId ? { tenantId, OR: [{ projectId }, { projectId: null }] } : { tenantId },
        include: { attempts: true },
        take: 150,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.lookaheadPlan.findMany({
        where: projectWhere,
        take: 60,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.auditLog.findMany({
        where: projectId ? { tenantId, OR: [{ projectId }, { projectId: null }] } : { tenantId },
        take: 200,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    for (const p of projects) {
      const erpCfg = p.erpConfigJson as Record<string, unknown> | null;
      const bldText = p.buildings
        .map((b) => `${b.name} (${b.code}, ${b.floors} pisos)`)
        .join(', ');
      docs.push({
        tenantId,
        projectId: p.id,
        sourceType: 'PROJECT',
        sourceId: p.id,
        title: `Obra ${p.name} (${p.code})`,
        content: [
          `Obra ${p.name}, código ${p.code}, ubicación: ${p.location || 'por definir'}.`,
          `Gasto fijo diario de obra: $${p.siteFixedDailyClp.toLocaleString('es-CL')} CLP.`,
          bldText ? `Edificios: ${bldText}.` : '',
          erpCfg?.provider
            ? `ERP conectado: ${String(erpCfg.displayName || erpCfg.provider)} (${String(erpCfg.baseUrl || '')}).`
            : 'Sin ERP externo configurado (usa bodega local).',
        ]
          .filter(Boolean)
          .join(' '),
        metadata: { code: p.code, buildings: p.buildings.length },
      });

      if (p.budgetAccounts.length) {
        const budgetLines = p.budgetAccounts.map(
          (a) =>
            `${a.accountType}: presupuestado $${(a.budgetClp ?? 0).toLocaleString('es-CL')}, comprometido $${(a.committedClp ?? 0).toLocaleString('es-CL')}, gastado $${(a.spentClp ?? 0).toLocaleString('es-CL')}`,
        );
        docs.push({
          tenantId,
          projectId: p.id,
          sourceType: 'BUDGET',
          sourceId: `budget:${p.id}`,
          title: `Presupuesto obra ${p.name}`,
          content: `Cuentas presupuestarias de ${p.name}: ${budgetLines.join(' | ')}.`,
        });
      }

      for (const s of p.stocks) {
        docs.push({
          tenantId,
          projectId: p.id,
          sourceType: 'INVENTORY',
          sourceId: s.id,
          title: `Bodega ${p.name}: ${s.resource.name} (${s.resource.sku})`,
          content: `Material/recurso ${s.resource.name} (SKU ${s.resource.sku}, tipo ${s.resource.resourceType}) en obra ${p.name}: disponible ${s.availableQty} ${s.resource.unit}, reservado ${s.reservedQty} ${s.resource.unit}.`,
          metadata: { sku: s.resource.sku, availableQty: s.availableQty },
        });
      }

      for (const po of p.purchaseOrders) {
        docs.push({
          tenantId,
          projectId: p.id,
          sourceType: 'PURCHASE_ORDER',
          sourceId: po.id,
          title: `OC ${po.poNumber} · ${po.resource.name} (${po.supplierName})`,
          content: `Orden de compra ${po.poNumber} en obra ${p.name}: proveedor ${po.supplierName}, material ${po.resource.name} (${po.resource.sku}), ordenado ${po.orderedQty}, despachado ${po.dispatchedQty}, saldo pendiente ${po.remainingQty} ${po.resource.unit}, estado ${po.status}, despacho solicitado: ${po.dispatchRequested ? 'sí' : 'no'}.`,
          metadata: { poNumber: po.poNumber, status: po.status, supplier: po.supplierName },
        });
      }

      for (const ver of p.planVersions) {
        for (const t of ver.tasks.slice(0, 120)) {
          docs.push({
            tenantId,
            projectId: p.id,
            sourceType: 'GANTT_TASK',
            sourceId: t.id,
            title: `Carta Gantt ${p.code}: ${t.wbsCode} ${t.name}`,
            content: `Partida ${t.wbsCode} - ${t.name} en obra ${p.name} (plan ${ver.label}). Inicio ${t.plannedStart || 'N/A'}, término ${t.plannedEnd || 'N/A'}, duración ${t.durationDays} días, estado ${t.status}.`,
            metadata: { wbsCode: t.wbsCode, status: t.status },
          });
        }
      }
    }

    for (const lp of lookaheadPlans) {
      const tasksArr = Array.isArray(lp.tasksJson) ? (lp.tasksJson as Array<Record<string, unknown>>) : [];
      const taskSummary = tasksArr
        .slice(0, 40)
        .map((t) =>
          `${String(t.wbsCode || t.code || '')} ${String(t.name || t.title || '')} (${String(t.completionStatus || t.status || '')})`.trim(),
        )
        .join('; ');
      docs.push({
        tenantId,
        projectId: lp.projectId,
        sourceType: 'LOOKAHEAD_PLAN',
        sourceId: lp.id,
        title: `Planificación Lookahead: ${lp.title}`,
        content: `Planificación ${lp.title}, edificio ${lp.buildingName || 'general'}, semanas ${lp.startWeekNumber} a ${lp.endWeekNumber}, estado ${lp.status}. Partidas (${tasksArr.length}): ${taskSummary || 'sin detalle'}.`,
        metadata: { startWeek: lp.startWeekNumber, endWeek: lp.endWeekNumber, status: lp.status },
      });
    }

    for (const c of contacts) {
      docs.push({
        tenantId,
        projectId: c.projectId,
        sourceType: 'CONTACT',
        sourceId: c.id,
        title: `Contacto ${c.name} (${c.company || c.roleLabel || c.contactType})`,
        content: `Contacto ${c.name}, tipo ${c.contactType}, empresa ${c.company || 'N/A'}, cargo ${c.roleLabel || 'N/A'}, especialidad ${c.specialty || 'N/A'}, teléfono ${c.phone || 'N/A'}, correo ${c.email || 'N/A'}, canal preferido ${c.preferredChannel}. Notas: ${c.agentNotes || ''}.`,
        metadata: { contactType: c.contactType, preferredChannel: c.preferredChannel },
      });
    }

    for (const con of constraints) {
      docs.push({
        tenantId,
        projectId: con.projectId,
        sourceType: 'CONSTRAINT',
        sourceId: con.id,
        title: `Restricción ${con.wbsCode}: ${con.taskName}`,
        content: `Restricción en partida ${con.wbsCode} (${con.taskName}), estado ${con.status}. Causa: ${con.cause}. Detalle: ${con.sourceText}. Atraso estimado: ${con.slipDays} días. ${con.materialName ? `Material: ${con.materialName} (faltante ${con.shortageQty ?? 0} ${con.unit || ''}).` : ''} ${con.erpPoNumber ? `OC ERP: ${con.erpPoNumber}.` : ''}`,
        metadata: { wbsCode: con.wbsCode, status: con.status, slipDays: con.slipDays },
      });
    }

    for (const dec of decisions) {
      docs.push({
        tenantId,
        projectId: dec.projectId,
        sourceType: 'DECISION',
        sourceId: dec.id,
        title: `Decisión ${dec.folio}: ${dec.title}`,
        content: `Folio ${dec.folio}, partida ${dec.wbsCode}, estado ${dec.status}. Costo: $${dec.costClp} CLP, beneficio proyectado: $${dec.projectedBenefitClp} CLP, días recuperados: ${dec.recoverDays}. Decidido por ${dec.decidedByEmail}.`,
        metadata: { folio: dec.folio, status: dec.status, recoverDays: dec.recoverDays },
      });
    }

    for (const ev of siteEvents) {
      const isWa = ev.channel === 'WHATSAPP_DM' || ev.channel === 'WHATSAPP_GROUP';
      const extracted = ev.extractedJson ? JSON.stringify(ev.extractedJson).slice(0, 600) : '';
      docs.push({
        tenantId,
        projectId: ev.projectId,
        sourceType: isWa ? 'WHATSAPP' : 'SITE_EVENT',
        sourceId: ev.id,
        title: `${isWa ? 'WhatsApp' : ev.channel} · ${ev.senderName || ev.senderRef || 'Terreno'}`,
        content: `[${ev.createdAt.toISOString()}] Canal ${ev.channel}, remitente ${ev.senderName || ev.senderRef || 'desconocido'}. Mensaje: ${ev.rawText}. ${extracted ? `Análisis/Extracción: ${extracted}.` : ''} ${ev.category4m ? `4M: ${ev.category4m}.` : ''} ${ev.isHseCritical ? 'ALERTA HSE CRÍTICA.' : ''}`,
        metadata: { channel: ev.channel, isHseCritical: ev.isHseCritical, category4m: ev.category4m },
      });
    }

    for (const run of automationRuns) {
      docs.push({
        tenantId,
        projectId: run.projectId,
        sourceType: 'AUTOMATION_RUN',
        sourceId: run.id,
        title: `Automatización: ${run.rule?.name || run.triggerSource}`,
        content: `Ejecución de automatización (${run.triggerSource}, modo ${run.mode}) estado ${run.status}. Evaluados: ${run.itemsEvaluated}, coincidentes: ${run.itemsMatched}, misiones creadas: ${run.missionsCreated}. Resumen: ${run.summary}.`,
        metadata: { status: run.status, mode: run.mode, triggerSource: run.triggerSource },
      });
    }

    for (const m of missions) {
      const attemptsText = m.attempts
        .map((a) => {
          const transcript = a.transcriptJson ? JSON.stringify(a.transcriptJson).slice(0, 600) : '';
          return `Paso ${a.stepIndex} (${a.channel} → ${a.recipient}, ${a.status}): ${a.responseSummary || a.outboundPayload} ${transcript}`;
        })
        .join(' | ');
      docs.push({
        tenantId,
        projectId: m.projectId,
        sourceType: 'AGENT_MISSION',
        sourceId: m.id,
        title: `Misión Agente: ${m.entityTitle} (${m.targetName})`,
        content: `Misión autónoma (${m.status}) para ${m.targetName} (${m.targetRoleOrType}): ${m.entityTitle}. Objetivo: ${m.objectivePrompt}. Resultado: ${m.outcomeSummary || ''}. Intentos: ${attemptsText}`,
        metadata: { status: m.status, targetName: m.targetName },
      });

      for (const a of m.attempts) {
        if (a.channel === 'CALL' && (a.transcriptJson || a.responseSummary)) {
          docs.push({
            tenantId,
            projectId: m.projectId,
            sourceType: 'VOICE_CALL',
            sourceId: `attempt:${a.id}`,
            title: `Llamada IA a ${a.recipient} (${m.entityTitle})`,
            content: `Transcripción/resumen llamada telefónica IA (${a.status}) con ${a.recipient} por misión "${m.entityTitle}": ${a.responseSummary || ''} ${a.transcriptJson ? JSON.stringify(a.transcriptJson) : ''}`,
            metadata: { missionId: m.id, status: a.status },
          });
        }
      }
    }

    for (const log of auditLogs) {
      docs.push({
        tenantId,
        projectId: log.projectId,
        sourceType: 'AUDIT_LOG',
        sourceId: log.id,
        title: `Bitácora ${log.folio || log.action} (${log.actorEmail || 'sistema'})`,
        content: `[${log.createdAt.toISOString()}] Folio ${log.folio || 'N/A'}, acción ${log.action} por ${log.actorEmail || 'sistema'}. Detalle: ${log.payloadJson ? JSON.stringify(log.payloadJson).slice(0, 800) : ''}`,
        metadata: { action: log.action, folio: log.folio },
      });
    }

    const { count, embeddingModel } = await this.upsertBatch(docs);
    const bySourceType: Record<string, number> = {};
    for (const d of docs) {
      bySourceType[d.sourceType] = (bySourceType[d.sourceType] || 0) + 1;
    }

    return {
      tenantId,
      indexed: count,
      bySourceType,
      embeddingModel,
      durationMs: Date.now() - started,
    };
  }
}
