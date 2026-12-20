import { reveal, prefersReducedMotion } from '../industrial/motion';
import { ViewSkeleton } from '../industrial/ViewSkeleton';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUpRight, CheckCircle2, AlertTriangle, Send, ClipboardList } from 'lucide-react';
import { api } from '../lib/api';

import { openHseReport } from '../lib/hse';

const quickPrompts = (name?: string) => [
  '¿Qué obra tiene mayor exposición hoy en días, CLP y UF?',
  '¿Qué trabas activas tenemos y qué decisiones con folio aprobó jefatura?',
  name ? `¿Cuál es el saldo de las 7 cuentas presupuestarias de ${name}?`
    : '¿Cómo consulto las cuentas presupuestarias de una obra?',
];

const CATEGORY_LABELS: Record<string, string> = {
  MATERIALES: 'Materiales',
  MANO_DE_OBRA: 'Mano de Obra',
  MAQUINARIA: 'Maquinaria',
  METODO: 'Planos y Método',
};

interface AssistantPanelProps {
  defaultProjectName?: string;
  allowHse?: boolean;
  onNavigate?: (path: string, section: 'planning' | 'decisions' | 'projects') => void;
}

const BOLD_TOKEN_RE = /(\*\*[^*]+\*\*)/g;

function renderFormattedAnswer(text: string) {
  return text.split('\n').map((line, lineIdx) => {
    const parts = line.split(BOLD_TOKEN_RE);
    return (
      <div key={lineIdx} className={line.trim() === '' ? 'h-2' : undefined}>
        {parts.map((part, i) =>
          part.startsWith('**') && part.endsWith('**') ? (
            <strong key={i} className="font-semibold text-[#17191C]">
              {part.slice(2, -2)}
            </strong>
          ) : (
            <span key={i}>{part}</span>
          ),
        )}
      </div>
    );
  });
}

function submitShortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }
}

function showResult(node: HTMLElement | null) {
  if (!node) return;
  const top = node.getBoundingClientRect().top;
  // Avoid pulling the reader back if they have moved on while waiting.
  if (top > window.innerHeight - 180 && top < window.innerHeight + 300) {
    node.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
  }
  return reveal(node);
}

export function AssistantPanel({ defaultProjectName, allowHse, onNavigate }: AssistantPanelProps) {
  const [status, setStatus] = useState<{ configured: boolean; model: string } | null>(null);
  const [question, setQuestion] = useState(
    defaultProjectName
      ? `¿Qué obra tiene mayor exposición hoy en CLP y UF y qué órdenes de compra faltan por despachar?`
      : '¿Qué obras activas tenemos hoy y qué alertas de bodega o compras están pendientes?',
  );
  const [answer, setAnswer] = useState<string | null>(null);
  const [citations, setCitations] = useState<
    Array<{ label: string; path: string; section: 'planning' | 'decisions' | 'projects'; detail: string }>
  >([]);
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);

  const [sampleReport, setSampleReport] = useState(
    'Falta acero para la losa del piso 3, la cuadrilla quedaría parada mañana.',
  );
  const [classification, setClassification] = useState<{
    category4m: string;
    isHseCritical: boolean;
    summary: string;
    suggestedAction: string;
  } | null>(null);
  const [classifying, setClassifying] = useState(false);
  const [classifyError, setClassifyError] = useState<string | null>(null);

  useEffect(() => {
    api
      .aiStatus()
      .then((s) => setStatus({ configured: s.configured, model: s.model }))
      .catch(() => setStatus(null));
  }, []);

  const response = useRef<HTMLDivElement>(null);
  const report = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (answer) return showResult(response.current);
  }, [answer]);
  useLayoutEffect(() => {
    if (classification) return showResult(report.current);
  }, [classification]);

  async function runAsk(q: string) {
    if (asking) return;
    setAsking(true);
    setAskError(null);
    setAnswer(null);
    setCitations([]);
    try {
      const res = await api.aiAsk(q);
      setAnswer(res.answer);
      setCitations(res.citations || []);
    } catch (err) {
      setAskError(err instanceof Error ? err.message : 'No pudimos obtener respuesta.');
    } finally {
      setAsking(false);
    }
  }

  async function handleAsk(e: React.FormEvent) {
    e.preventDefault();
    await runAsk(question);
  }

  async function handleClassify(e: React.FormEvent) {
    e.preventDefault();
    if (classifying) return;
    setClassifying(true);
    setClassifyError(null);
    setClassification(null);
    try {
      const res = await api.aiClassify(sampleReport);
      setClassification(res.classification);
    } catch (err) {
      setClassifyError(err instanceof Error ? err.message : 'No pudimos clasificar el aviso.');
    } finally {
      setClassifying(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="sr-only">Consultas sobre tus obras</h2>
          <p className="text-[13px] text-[#4B525E]">
            Pregunta en lenguaje natural por obras, edificios, bodega compartida y órdenes de compra de tu constructora.
          </p>
        </div>
        {status && (
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border text-[12px] font-medium ${
              status.configured
                ? 'bg-[#EDF7F1] border-[#B7E1C8] text-[#157347]'
                : 'bg-[#FDF3EC] border-[#F5CBB0] text-[#B84A0E]'
            }`}
          >
            {status.configured ? (
              <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.75} />
            )}
            {status.configured
              ? 'Asistente activo'
              : 'Asistente sin configurar'}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-5 space-y-4">
          <h3 className="text-[15px] font-semibold text-[#17191C]">Preguntar sobre mi constructora</h3>
          <div className="dx-prompts">
            {quickPrompts(defaultProjectName).map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={asking}
                onClick={() => {
                  setQuestion(prompt);
                  void runAsk(prompt);
                }}
                className="text-left transition-colors"
              >
                {prompt}
              </button>
            ))}
          </div>
          <form onSubmit={handleAsk} className="space-y-3">
            <textarea
              required
              rows={3}
              aria-keyshortcuts="Control+Enter Meta+Enter"
              onKeyDown={submitShortcut}
              aria-label="Pregunta sobre la constructora"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="w-full p-3 rounded-[6px] border border-[#C8C5BA] text-[14px]"
            />
            <button
              type="submit"
              disabled={asking}
              className="min-h-11 px-4 rounded-[6px] bg-[#1C3D8C] hover:bg-[#153070] text-white text-[14px] font-medium inline-flex items-center gap-2 disabled:opacity-60"
            >
              <Send className="w-4 h-4" strokeWidth={1.75} />
              {asking ? 'Consultando...' : 'Consultar ahora'}
            </button>
          </form>

          {asking && <ViewSkeleton view="answer" label="Consultando tus obras…" />}
          {askError && (
            <div className="p-3.5 rounded-[6px] bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318] text-[13px]">
              {askError}
            </div>
          )}

          {answer && (
            <div className="space-y-3">
              <div role="status" ref={response} data-testid="assistant-answer" className="p-4 rounded-[6px] bg-[#F6F5F1] border border-[#E2E0D8] text-[14px] text-[#17191C] leading-relaxed space-y-1">
                {renderFormattedAnswer(answer)}
              </div>
              {citations.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
                    Fuentes verificables del motor y bitácora
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {citations.map((c, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => onNavigate?.(c.path, c.section)}
                        className="px-2.5 py-1.5 rounded-[6px] bg-white hover:bg-[#EBF0FA] border border-[#C5D4F2] text-left text-[12px] inline-flex items-center gap-1.5 transition-colors"
                      >
                        <div>
                          <div className="font-semibold text-[#132347]">{c.label}</div>
                          <div className="text-[11px] text-[#4B525E]">{c.detail}</div>
                        </div>
                        <ArrowUpRight className="w-3.5 h-3.5 text-[#1C3D8C] shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-[#1C3D8C]" strokeWidth={1.75} />
            <h3 className="text-[15px] font-semibold text-[#17191C]">
              Clasificar un aviso de terreno
            </h3>
          </div>
          <form onSubmit={handleClassify} className="space-y-3">
            <textarea
              required
              rows={3}
              aria-keyshortcuts="Control+Enter Meta+Enter"
              onKeyDown={submitShortcut}
              aria-label="Aviso de terreno"
              value={sampleReport}
              onChange={(e) => setSampleReport(e.target.value)}
              className="w-full p-3 rounded-[6px] border border-[#C8C5BA] text-[14px]"
            />
            <button
              type="submit"
              disabled={classifying}
              className="min-h-11 px-4 rounded-[6px] border border-[#1C3D8C] text-[#1C3D8C] hover:bg-[#EBF0FA] text-[14px] font-medium disabled:opacity-60"
            >
              {classifying ? 'Revisando aviso...' : 'Clasificar aviso'}
            </button>
            <p className="text-sm text-slate-600">La clasificación es un borrador. Para avisar al equipo, publica el reporte.</p>
            {allowHse && <button type="button" onClick={() => openHseReport({ description: sampleReport })}
              className="min-h-11 px-4 rounded-md bg-red-800 text-white">Reportar urgencia</button>}
          </form>

          {classifying && <ViewSkeleton view="answer" label="Revisando aviso…" />}
          {classifyError && (
            <div className="p-3.5 rounded-[6px] bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318] text-[13px]">
              {classifyError}
            </div>
          )}

          {classification && (
            <div ref={report} role="status" className="p-4 rounded-[6px] bg-[#F6F5F1] border border-[#E2E0D8] space-y-2 text-[14px]">
              <div className="flex flex-wrap gap-2">
                <span className="px-2.5 py-0.5 rounded-[4px] bg-[#EBF0FA] border border-[#C5D4F2] text-[#1C3D8C] text-[12px] font-medium">
                  {CATEGORY_LABELS[classification.category4m] || classification.category4m}
                </span>
                {classification.isHseCritical && (
                  <span className="px-2.5 py-0.5 rounded-[4px] bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318] text-[12px] font-medium">
                    Alerta de Seguridad · Urgente
                  </span>
                )}
              </div>
              <p className="text-[#17191C]">
                <strong>Resumen:</strong> {classification.summary}
              </p>
              <p className="text-[#4B525E]">
                <strong>Acción sugerida:</strong> {classification.suggestedAction}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
