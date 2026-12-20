import { useCallback, useEffect, useState } from 'react';
import {
  Database,
  RefreshCw,
  Search,
  Sparkles,
  CheckCircle2,
  Layers,
} from 'lucide-react';
import {
  api,
  type ProjectItem,
  type VectorDocumentItem,
  type VectorSearchHitItem,
  type VectorStatsResponse,
  type VectorSyncResponse,
} from '../lib/api';

interface VectorMemoryPanelProps {
  projects: ProjectItem[];
  canSync: boolean;
}

const SOURCE_LABELS: Record<string, string> = {
  COMPANY_PROFILE: 'Perfil Empresa',
  PROJECT: 'Obras y Edificios',
  BUDGET: 'Presupuesto',
  GANTT_TASK: 'Carta Gantt',
  LOOKAHEAD_PLAN: 'Planificación Lookahead',
  INVENTORY: 'Bodega / Stock',
  PURCHASE_ORDER: 'Órdenes de Compra',
  CONTACT: 'Contactos y Proveedores',
  CONSTRAINT: 'Restricciones 4M',
  DECISION: 'Decisiones y Ahorros',
  WHATSAPP: 'Historial WhatsApp',
  VOICE_CALL: 'Transcripciones Llamadas',
  AUTOMATION_RUN: 'Automatizaciones',
  AGENT_MISSION: 'Misiones Agente',
  SITE_EVENT: 'Eventos de Terreno',
  AUDIT_LOG: 'Bitácora Auditable',
  ASSISTANT_CHAT: 'Chat Destrabito',
};

export function VectorMemoryPanel({ projects, canSync }: VectorMemoryPanelProps) {
  const [projectId, setProjectId] = useState<string>('');
  const [sourceFilter, setSourceFilter] = useState<string>('');
  const [stats, setStats] = useState<VectorStatsResponse | null>(null);
  const [docs, setDocs] = useState<VectorDocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<VectorSyncResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<VectorSearchHitItem[] | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [s, d] = await Promise.all([
        api.vectorStats(projectId || undefined),
        api.vectorDocuments({
          projectId: projectId || undefined,
          sourceType: sourceFilter || undefined,
          limit: 40,
        }),
      ]);
      setStats(s);
      setDocs(d);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos cargar la memoria vectorial.');
    } finally {
      setLoading(false);
    }
  }, [projectId, sourceFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleSync() {
    setSyncing(true);
    setError(null);
    setSyncResult(null);
    try {
      const res = await api.vectorSync(projectId || undefined);
      setSyncResult(res);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al sincronizar la base vectorial.');
    } finally {
      setSyncing(false);
    }
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (query.trim().length < 2) return;
    setSearching(true);
    setError(null);
    try {
      const res = await api.vectorSearch(query.trim(), {
        projectId: projectId || undefined,
        sourceTypes: sourceFilter ? [sourceFilter] : undefined,
        limit: 10,
      });
      setHits(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error en la búsqueda semántica.');
    } finally {
      setSearching(false);
    }
  }

  const sourceEntries = Object.entries(stats?.bySourceType || {}).sort((a, b) => b[1] - a[1]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-[17px] font-semibold text-[#17191C] flex items-center gap-2">
            <Database className="w-5 h-5 text-[#1C3D8C]" strokeWidth={1.75} />
            Memoria Vectorial de la Constructora (pgvector)
          </h2>
          <p className="text-[13px] text-[#4B525E] mt-0.5">
            Indexa automáticamente el onboarding, Carta Gantt, ERP, llamadas IA, WhatsApp, automatizaciones y bitácora para nutrir todas las consultas del sistema.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px] text-[#17191C]"
          >
            <option value="">Todas las obras</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} · {p.name}
              </option>
            ))}
          </select>

          {canSync && (
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSync()}
              className="h-9 px-3.5 rounded-[6px] bg-[#1C3D8C] hover:bg-[#153070] text-white text-[13px] font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Indexando...' : 'Sincronizar todo ahora'}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="px-4 py-3 rounded-[6px] bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318] text-[13px]">
          {error}
        </div>
      )}

      {syncResult && (
        <div className="px-4 py-3 rounded-[6px] bg-[#EDF7F1] border border-[#B7E1C8] text-[#157347] text-[13px] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>
            Sincronización completada: <strong>{syncResult.indexed}</strong> documentos vectorizados con{' '}
            <code className="font-numeric">{syncResult.embeddingModel}</code> en {syncResult.durationMs} ms.
          </span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-4">
          <div className="text-[12.5px] text-[#4B525E]">Documentos vectorizados</div>
          <div className="text-[26px] font-semibold font-numeric text-[#17191C] mt-1">
            {loading ? '…' : (stats?.totalDocuments ?? 0).toLocaleString('es-CL')}
          </div>
          <div className="text-[11.5px] text-[#6B7280] mt-1">
            {sourceEntries.length} fuentes activas
          </div>
        </div>

        <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-4">
          <div className="text-[12.5px] text-[#4B525E]">Motor y embeddings</div>
          <div className="text-[14px] font-semibold text-[#132347] mt-1.5">
            {stats?.engine || 'pgvector (HNSW cosine · 1536d)'}
          </div>
          <div className="text-[11.5px] text-[#6B7280] mt-1 font-numeric">
            Modelo: {stats?.embeddingModel || 'text-embedding-3-small'}
          </div>
        </div>

        <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-4">
          <div className="text-[12.5px] text-[#4B525E]">Última indexación</div>
          <div className="text-[14px] font-semibold text-[#17191C] mt-1.5">
            {stats?.lastIndexedAt
              ? new Date(stats.lastIndexedAt).toLocaleString('es-CL')
              : 'Pendiente de sincronizar'}
          </div>
          <div className="text-[11.5px] text-[#6B7280] mt-1">
            Ingesta en vivo activa para llamadas, WhatsApp y bitácora
          </div>
        </div>
      </div>

      {/* Semantic Search */}
      <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#1C3D8C]" />
          <h3 className="text-[15px] font-semibold text-[#17191C]">
            Búsqueda semántica en memoria vectorial
          </h3>
        </div>
        <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ej. ¿Qué dijo el proveedor de sanitarios en la llamada? / partidas críticas / quiebre de stock"
              className="w-full h-10 pl-9 pr-3 rounded-[6px] border border-[#C8C5BA] text-[14px]"
            />
          </div>
          <button
            type="submit"
            disabled={searching || query.trim().length < 2}
            className="h-10 px-4 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13.5px] font-medium disabled:opacity-50"
          >
            {searching ? 'Buscando...' : 'Buscar en vectores'}
          </button>
          {hits !== null && (
            <button
              type="button"
              onClick={() => {
                setHits(null);
                setQuery('');
              }}
              className="h-10 px-3 rounded-[6px] border border-[#C8C5BA] text-[13px] text-[#4B525E] hover:bg-[#F6F5F1]"
            >
              Limpiar
            </button>
          )}
        </form>

        {hits !== null && (
          <div className="space-y-2.5 pt-2">
            <div className="text-[12px] font-medium text-[#4B525E]">
              {hits.length} coincidencias semánticas encontradas
            </div>
            {hits.length === 0 ? (
              <p className="text-[13px] text-[#6B7280]">
                Sin resultados. Ejecuta &ldquo;Sincronizar todo ahora&rdquo; si la base vectorial aún no ha sido poblada.
              </p>
            ) : (
              <div className="space-y-2">
                {hits.map((h) => (
                  <div
                    key={h.id}
                    className="p-3.5 rounded-[6px] border border-[#E2E0D8] bg-[#FBFBF9] space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-[#EBF0FA] text-[#1C3D8C] text-[11px] font-medium">
                          {SOURCE_LABELS[h.sourceType] || h.sourceType}
                        </span>
                        <span className="text-[13.5px] font-semibold text-[#17191C]">{h.title}</span>
                      </div>
                      <span className="text-[11.5px] font-numeric px-2 py-0.5 rounded bg-[#EDF7F1] text-[#157347] font-medium">
                        Similitud {(h.similarity * 100).toFixed(1)}%
                      </span>
                    </div>
                    <p className="text-[12.5px] text-[#4B525E] whitespace-pre-wrap line-clamp-4">
                      {h.content}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Distribution by Source + Recent Indexed Documents */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[14.5px] font-semibold text-[#17191C] flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-[#1C3D8C]" />
              Fuentes indexadas
            </h3>
            {sourceFilter && (
              <button
                type="button"
                onClick={() => setSourceFilter('')}
                className="text-[11.5px] text-[#1C3D8C] underline"
              >
                Ver todas
              </button>
            )}
          </div>
          {sourceEntries.length === 0 ? (
            <p className="text-[13px] text-[#6B7280]">
              Aún no hay documentos indexados. Haz clic en &ldquo;Sincronizar todo ahora&rdquo;.
            </p>
          ) : (
            <div className="space-y-1.5">
              {sourceEntries.map(([type, count]) => {
                const active = sourceFilter === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setSourceFilter(active ? '' : type)}
                    className={`w-full px-3 py-2 rounded-[6px] border text-left flex items-center justify-between text-[13px] transition-colors ${
                      active
                        ? 'bg-[#EBF0FA] border-[#1C3D8C] text-[#132347] font-medium'
                        : 'bg-[#FBFBF9] border-[#E2E0D8] text-[#17191C] hover:bg-[#F6F5F1]'
                    }`}
                  >
                    <span>{SOURCE_LABELS[type] || type}</span>
                    <span className="font-numeric font-semibold">{count}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-2 bg-white border border-[#E2E0D8] rounded-[8px] p-5 space-y-3">
          <h3 className="text-[14.5px] font-semibold text-[#17191C]">
            Últimos registros vectorizados {sourceFilter ? `· ${SOURCE_LABELS[sourceFilter] || sourceFilter}` : ''}
          </h3>
          {loading ? (
            <p className="text-[13px] text-[#6B7280]">Cargando documentos…</p>
          ) : docs.length === 0 ? (
            <p className="text-[13px] text-[#6B7280]">No hay registros en esta vista.</p>
          ) : (
            <div className="divide-y divide-[#ECEAE3] max-h-[460px] overflow-y-auto pr-1">
              {docs.map((d) => (
                <div key={d.id} className="py-2.5 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="px-2 py-0.5 rounded bg-[#EFEDE7] text-[#4B525E] text-[11px] font-medium shrink-0">
                        {SOURCE_LABELS[d.sourceType] || d.sourceType}
                      </span>
                      <span className="text-[13px] font-medium text-[#17191C] truncate">
                        {d.title}
                      </span>
                    </div>
                    <span className="text-[11px] text-[#6B7280] font-numeric shrink-0">
                      {new Date(d.updatedAt).toLocaleString('es-CL')}
                    </span>
                  </div>
                  <p className="text-[12px] text-[#4B525E] line-clamp-2">{d.content}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
