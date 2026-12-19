import { ArrowRight, LoaderCircle, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { planAutomation } from '../assistant/plan-automation';
import { WorkspaceDialog } from '../industrial/WorkspaceDialog';
import type {
  AutomationCatalogResponse,
  ExternalContactItem,
  ProjectItem,
  UpsertAutomationPayload,
} from '../lib/api';
import { DropdownSelect } from './DropdownSelect';

const examples = [
  'Si el presupuesto supera el 90%, muestra una alerta en pantalla.',
  'Cuando una OC lleve 3 días de atraso, avisa por WhatsApp a Adquisiciones.',
  'Cuando una traba afecte la ruta crítica, registra un folio en bitácora.',
];

interface Props {
  catalog: AutomationCatalogResponse;
  contacts: ExternalContactItem[];
  projects: ProjectItem[];
  canWriteGlobal: boolean;
  initialProjectId: string | null;
  instruction: string;
  onDismiss: () => void;
  onPreview: (rule: UpsertAutomationPayload, instruction: string) => void;
}

export function AutomationPrompt({
  catalog,
  contacts,
  projects,
  canWriteGlobal,
  initialProjectId,
  instruction,
  onDismiss,
  onPreview,
}: Props) {
  const [message, setMessage] = useState(instruction);
  const [projectId, setProjectId] = useState(initialProjectId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    input.current?.focus();
    return () => pending.current?.abort();
  }, []);

  function dismiss() {
    pending.current?.abort();
    onDismiss();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending.current || !message.trim()) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const rule = await planAutomation(
        message,
        projectId,
        projects,
        canWriteGlobal,
        catalog,
        contacts,
        controller.signal,
      );
      if (!controller.signal.aborted) onPreview(rule, message.trim());
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(
          cause instanceof Error ? cause.message : 'No se pudo preparar la vista previa. Inténtalo de nuevo.',
        );
        setBusy(false);
      }
    } finally {
      pending.current = null;
    }
  }

  return (
    <WorkspaceDialog label="Describir regla" className="dx-rule-prompt" onDismiss={dismiss}>
      <form onSubmit={submit} className="dx-dialog-body space-y-4">
        <div>
          <h2 className="flex items-center gap-2">
            <Sparkles size={20} /> Describir regla
          </h2>
          <p className="mt-1 text-[var(--dx-muted)]">
            {instruction
              ? 'Una nueva vista previa reemplazará los cambios del borrador.'
              : 'Podrás editar la vista previa antes de guardar la regla pausada.'}
          </p>
        </div>
        <div>
          <label htmlFor="rule-project" className="block font-semibold mb-1.5">
            Obra a vigilar
          </label>
          <DropdownSelect
            id="rule-project"
            fullWidth
            disabled={busy}
            value={projectId ?? ''}
            onChange={(value) => {
              setProjectId(value || null);
              setError('');
            }}
            options={[
              ...(canWriteGlobal ? [{ value: '', label: 'Todas las obras de la constructora' }] : []),
              ...projects.map((p) => ({ value: p.id, label: p.name + ' (' + p.code + ')' })),
            ]}
          />
        </div>
        <div>
          <label htmlFor="rule-instruction" className="block font-semibold mb-1.5">
            ¿Cuándo se activa y qué debe hacer?
          </label>
          <textarea
            id="rule-instruction"
            ref={input}
            value={message}
            disabled={busy}
            rows={4}
            maxLength={2000}
            required
            placeholder="Cuando…"
            onChange={(event) => {
              setMessage(event.target.value);
              setError('');
            }}
            className="block w-full resize-y border border-[var(--dx-line)] bg-[var(--dx-soft)] p-3 text-base sm:text-sm"
          />
          {error && (
            <p role="alert" className="mt-2 text-[#B42318]">
              {error}
            </p>
          )}
        </div>
        <div>
          <p className="font-semibold">Probar un ejemplo</p>
          <div className="dx-prompts">
            {examples.map((example) => (
              <button
                key={example}
                type="button"
                disabled={busy}
                className="text-left"
                onClick={() => {
                  setMessage(example);
                  setError('');
                  input.current?.focus();
                }}
              >
                {example}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-end gap-3">
          <button type="button" onClick={dismiss} className="min-h-11 px-2 font-semibold">
            Cancelar
          </button>
          <button
            type="submit"
            disabled={busy || !message.trim()}
            aria-live="polite"
            className="dx-submit min-h-11 inline-flex items-center justify-center gap-2 px-4"
          >
            {busy ? (
              <>
                <LoaderCircle size={16} className="motion-safe:animate-spin" /> Preparando…
              </>
            ) : (
              <>
                Generar vista previa <ArrowRight size={16} />
              </>
            )}
          </button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
