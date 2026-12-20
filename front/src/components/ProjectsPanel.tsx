import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { prefersReducedMotion, reveal } from '../industrial/motion';
import { ProjectPicker } from '../industrial/ProjectPicker';
import { BuildingPlan } from '../industrial/BuildingPlan';
import { BuildingLocation } from './BuildingLocation';
import {
  Building2,
  Clock,
  Box,
  Plus,
  Truck,
  Pencil,
  Trash2,
  ChevronRight,
  MapPin,
  Wallet,
  ArrowUpRight,
  CircleCheck,
  Info,
  X,
} from 'lucide-react';
import { DAY_LABELS, formatQuantity, ProjectEditor, workingShift, type Editor } from './ProjectEditor';
import { InternalDispatches } from './InternalDispatches';
import { formatClp, type AuthUser, type ProjectItem } from '../lib/api';

interface ProjectsPanelProps {
  projectSlot: HTMLElement | null;
  user: AuthUser;
  projects: ProjectItem[];
  onRefresh: () => Promise<void>;
}

type Order = ProjectItem['purchaseOrders'][number];

function show(element: HTMLElement | null, block: ScrollLogicalPosition = 'start') {
  element?.scrollIntoView({ block, behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
}

function showBuilding(details: HTMLDetailsElement) {
  const row = details.parentElement;
  const list = row?.parentElement;
  if (!row || !list) return;
  if (list.scrollHeight > list.clientHeight) {
    // On wide screens the drawing and its list scroll independently. Keep
    // the summary in view even when the open details are taller than the list.
    list.scrollTo({
      top: list.scrollTop + row.getBoundingClientRect().top - list.getBoundingClientRect().top - 4,
      behavior: prefersReducedMotion() ? 'instant' : 'smooth',
    });
    show(list.parentElement, 'nearest');
  } else {
    show(row, 'nearest');
  }
}

function ProjectShortcuts({ project }: { project: ProjectItem }) {
  const destinations = [
    { id: 'edificios-', label: 'Edificios', Icon: Building2, count: project.buildings.length },
    { id: 'bodega-', label: 'Bodega', Icon: Box, count: project.stocks.length },
  ];
  if (project.purchaseOrders.length) {
    destinations.push({ id: 'ordenes-', label: 'Órdenes', Icon: Truck, count: project.purchaseOrders.length });
  }
  return (
    <div className="dx-jumps" role="group" aria-label={`Ir a una sección de ${project.name}`}>
      {destinations.map(({ id, label, Icon, count }) => (
        <button
          key={id}
          type="button"
          aria-controls={id + project.id}
          onClick={() => {
            const section = document.getElementById(id + project.id);
            section?.focus({ preventScroll: true });
            show(section);
          }}
        >
          <Icon size={16} />
          {label}
          <sup>{count}</sup>
        </button>
      ))}
    </div>
  );
}

function needsDispatch(order: Order) {
  return (
    order.status === 'OPEN' &&
    order.remainingQty > 0 &&
    !order.dispatchRequested &&
    (!order.dispatchWaStatus || order.dispatchWaStatus === 'FAILED')
  );
}

function editorKey(editor: Editor) {
  const key = [editor.kind, editor.project?.id];
  if (editor.kind === 'dispatch') {
    const { id, supplierName, remainingQty, resource } = editor.order;
    key.push(id, supplierName, String(remainingQty), resource.name, resource.unit, editor.project.name);
  } else if (editor.kind === 'building' || editor.kind === 'delete') {
    key.push(editor.building?.id, editor.building?.updatedAt);
  } else if (editor.kind === 'project' || editor.kind === 'hours') {
    key.push(editor.project?.updatedAt);
  }
  return JSON.stringify(key);
}

function currentEditor(editor: Editor, projects: ProjectItem[]): Editor | undefined {
  if (!editor.project) return editor;
  const project = projects.find((p) => p.id === editor.project?.id);
  if (!project) return;
  if (editor.kind === 'dispatch') {
    const order = project.purchaseOrders.find((po) => po.id === editor.order.id);
    return order && needsDispatch(order) ? { ...editor, project, order } : undefined;
  }
  if ((editor.kind === 'building' || editor.kind === 'delete') && editor.building) {
    const building = project.buildings.find((b) => b.id === editor.building?.id);
    return building && { ...editor, project, building };
  }
  return { ...editor, project };
}

type Feedback = { message: string; trackOrderId?: string; projectId?: string; kind: Editor['kind'] };

function deliveryFeedback(feedback: Feedback, projects: ProjectItem[]) {
  if (!feedback.trackOrderId) return feedback.message;
  const order = projects.flatMap((p) => p.purchaseOrders).find((po) => po.id === feedback.trackOrderId);
  if (order?.dispatchWaStatus === 'FAILED') return 'Falló el envío de WhatsApp para ' + order.poNumber + '.';
  if (order?.dispatchWaStatus === 'SENT') return 'WhatsApp enviado para ' + order.poNumber + '.';
  if (order?.dispatchWaStatus === 'UNKNOWN')
    return 'Envío sin confirmar para ' + order.poNumber + '. Revisa WhatsApp.';
  return feedback.message;
}

const buildingDate = new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeZone: 'America/Santiago' });

export function ProjectsPanel({ projectSlot, user, projects, onRefresh }: ProjectsPanelProps) {
  const canManage = user.tenantRole === 'TENANT_ADMIN' || user.tenantRole === 'OPERATIONS_MANAGER';
  const keeper = !canManage && projects.some((project) => project.warehouse?.receive);

  const [editor, setEditor] = useState<Editor | null>(null);
  const [saving, setBusy] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState<ProjectItem[]>();
  const busy = saving || needsRefresh === projects;
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const dirty = useRef(false);

  const editorHost = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const feedbackHost = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!editor) {
      // Dispatch temporarily replaces its trigger with the preview form.
      const source = trigger.current;
      const button = source instanceof HTMLButtonElement ? source : source?.querySelector('button');
      if (!feedback && button?.isConnected) {
        button.focus({ preventScroll: true });
        show(button, 'nearest');
      }
      trigger.current = null;
      return;
    }
    editorHost.current?.focus({ preventScroll: true });
    show(editorHost.current, 'nearest');
    return reveal(editorHost.current);
  }, [editor, feedback]);
  useLayoutEffect(() => {
    if (!feedback) return;
    show(feedbackHost.current, 'nearest');
    return reveal(feedbackHost.current);
  }, [feedback]);

  const sending = projects.some((p) => p.purchaseOrders.some((po) => po.dispatchWaStatus === 'PENDING'));
  useEffect(() => {
    if (!sending || saving) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh(attempt: number) {
      if (!active) return;
      try {
        await onRefresh();
      } catch {
        // Keep checking a pending send across a temporary workspace outage.
      } finally {
        if (active) timer = setTimeout(() => refresh(attempt + 1), attempt < 5 ? 2000 : 15000);
      }
    }
    timer = setTimeout(() => refresh(1), 1500);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [sending, saving, onRefresh]);

  function open(next: Editor | null) {
    if (next && editor && editorKey(next) === editorKey(editor)) {
      editorHost.current?.focus({ preventScroll: true });
      show(editorHost.current, 'nearest');
      return;
    }
    if (
      next &&
      dirty.current &&
      !window.confirm('¿Descartar los cambios sin guardar y abrir el otro formulario?')
    )
      return;
    if (next && !editorHost.current?.contains(document.activeElement)) {
      const button = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
      trigger.current = next.kind === 'dispatch' ? button?.closest<HTMLElement>('.dx-order') ?? null : button;
    }
    dirty.current = false;
    setFeedback(null);
    setEditor(next);
  }

  async function onSaved(message: string, trackOrderId?: string) {
    if (!editor) return;
    dirty.current = false;
    setEditor(null);
    setFeedback({ message, trackOrderId, projectId: editor.project?.id, kind: editor.kind });
    try {
      await onRefresh();
    } catch {
      // A successful write followed by a failed refresh is still committed.
      // Do not allow a second stock entry or dispatch against stale data.
      setNeedsRefresh(projects);
    }
  }

  const creating = editor?.kind === 'project' && !editor.project;
  const current = editor && currentEditor(editor, projects);
  const form = editor &&
    (canManage || (editor.kind === 'receipt' && current?.project?.warehouse?.receive)) && (
      <div className="dx-editor" ref={editorHost} tabIndex={-1}>
        <ProjectEditor
          key={editorKey(editor)}
          editor={editor}
          busy={busy}
          setBusy={setBusy}
          onDirty={() => {
            dirty.current = true;
          }}
          onCancel={() => open(null)}
          onSaved={onSaved}
          stale={!current || editorKey(current) !== editorKey(editor)}
          onReload={current ? () => open(current) : undefined}
          onRefresh={onRefresh}
        />
      </div>
    );

  const totalBuildings = projects.reduce((acc, p) => acc + p.buildings.length, 0);
  const pendingDispatches = projects.reduce(
    (acc, p) => acc + p.purchaseOrders.filter(needsDispatch).length,
    0,
  );

  const feedbackProject = feedback && projects.find(p => p.id === feedback.projectId);
  const notice = feedback && (
    <div role="status" className="dx-project-notice" ref={feedbackHost}>
      {feedback.kind === 'dispatch' ? <Info size={19} /> : <CircleCheck size={19} />}
      <div>
        {deliveryFeedback(feedback, projects)}
        {needsRefresh === projects && (
          <p role="alert" className="mt-1 text-amber-800">
            Se guardó el cambio, pero no se pudo actualizar la vista. Reintenta la carga antes de continuar.
          </p>
        )}
      </div>
      {needsRefresh !== projects && (
        <button type="button" className="dx-icon" aria-label="Cerrar aviso" onClick={() => setFeedback(null)}>
          <X size={17} />
        </button>
      )}
    </div>
  );

  return (
    <div className="dx-projects">
      <ProjectPicker
        projects={projects}
        slot={projectSlot}
        busy={busy}
        onCreate={canManage ? () => open(creating ? null : { kind: 'project' }) : undefined}
      />
      {!feedbackProject && notice}
      {creating && form}

      {projects.length === 0 ? (
        <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-8 text-center text-[#4B525E]">
          No tienes obras asignadas todavía.
        </div>
      ) : (
        <div className="dx-project-list">
          {projects.map((project) => {
            const active = editor?.project?.id === project.id ? editor : null;
            const here = feedbackProject === project && notice;
            const canReceive = canManage || !!project.warehouse?.receive;
            const prioritizeWarehouse = !canManage && canReceive;
            const wh = workingShift(project);
            const daysText = wh.days.map((d) => DAY_LABELS[d] || d).join(', ');

            return (
              <div key={project.id} id={'obra-' + project.id} className="dx-project">
                <div className="dx-project-overview">
                  <div className="dx-project-heading">
                    <h3>{project.name}</h3>
                    <span>
                      <MapPin size={15} />
                      {project.location || 'Ubicación por definir'}
                    </span>
                    {canManage && (
                      <button
                        type="button"
                        disabled={busy}
                        className="dx-icon"
                        title="Editar obra"
                        aria-label="Editar obra"
                        onClick={() => open({ kind: 'project', project })}
                      >
                        <Pencil size={16} />
                      </button>
                    )}
                  </div>
                  <ProjectShortcuts project={project} />
                </div>
                {feedback?.kind !== 'receipt' && feedback?.kind !== 'dispatch' && here}
                {active && active.kind !== 'receipt' && active.kind !== 'dispatch' && form}
                <div className="dx-metrics dx-card">
                  <div>
                    <Wallet size={21} />
                    <span>
                      Gasto fijo diario<strong>{formatClp(project.siteFixedDailyClp)}</strong>
                    </span>
                  </div>
                  <div>
                    <Clock size={21} />
                    <span>
                      Horario jornada laboral
                      <strong>
                        {(daysText === 'Lun, Mar, Mié, Jue, Vie' ? 'Lunes a viernes' : daysText)} {wh.start}–{wh.end}
                      </strong>
                    </span>
                  </div>
                  {canManage && (
                    <button
                      type="button"
                      disabled={busy}
                      className="dx-icon"
                      title="Cambiar horario"
                      aria-label="Cambiar horario"
                      onClick={() => open({ kind: 'hours', project })}
                    >
                      <Pencil size={16} />
                    </button>
                  )}
                </div>

                <BuildingSection
                  project={project}
                  daysText={daysText}
                  wh={wh}
                  busy={busy}
                  canManage={canManage}
                  open={open}
                />

                <section
                  id={'bodega-' + project.id}
                  tabIndex={-1}
                  aria-label="Bodega"
                  className={`dx-card dx-stock ${prioritizeWarehouse ? 'dx-first' : ''}`}
                >
                  <div className="dx-row">
                    <h2>
                      <Box size={20} />
                      Bodega <sup>{project.stocks.length}</sup>
                    </h2>
                    {canReceive && (
                      <button
                        type="button"
                        disabled={busy || (!canManage && !project.resources?.length)}
                        onClick={() => open({ kind: 'receipt', project })}
                        className="dx-new"
                      >
                        <Plus className="w-4 h-4" /> {canManage ? 'Registrar material' : 'Recibir material'}
                      </button>
                    )}
                  </div>
                  {prioritizeWarehouse && !project.resources?.length && (
                    <p className="text-[13px]">Solicita el alta de materiales a administración.</p>
                  )}
                  {project.erpReadOnly && (
                    <p className="mb-2 text-[13px] text-[#4B525E]">
                      Inventario local. Las recepciones se concilian por separado con el ERP de solo lectura.
                    </p>
                  )}
                  {active?.kind === 'receipt' && form}
                  {feedback?.kind === 'receipt' && here}
                  {project.stocks.length === 0 && project.purchaseOrders.length === 0 && (
                    <p className="text-[13px] text-[#6B7280]">Sin datos cargados todavía.</p>
                  )}
                  <div className="dx-stock-list">
                    {project.stocks.map((s) => (
                      <div key={s.id} className="dx-resource">
                        <div>
                          <div>{s.resource.name}</div>
                          <span className="font-numeric text-xs text-[#6B7280]">{s.resource.sku}</span>
                        </div>
                        <span className="dx-quantity">
                          {formatQuantity(s.availableQty, s.resource.unit)}
                          <span className="sr-only"> en bodega</span>
                        </span>
                        {!!s.pendingErpReceiptQty && (
                          <p className="w-full text-amber-800">
                            Conciliación ERP pendiente ·{' '}
                            {formatQuantity(s.pendingErpReceiptQty, s.resource.unit)} de ingreso local
                          </p>
                        )}
                      </div>
                    ))}
                    <InternalDispatches project={project} refresh={onRefresh} busy={busy} />
                  </div>
                </section>
                {project.purchaseOrders.length > 0 && (
                  <section
                    id={'ordenes-' + project.id}
                    tabIndex={-1}
                    aria-label="Órdenes de compra"
                    className={`dx-orders ${project.purchaseOrders.some(needsDispatch) ? 'dx-priority' : ''}`}
                  >
                    <h2>Órdenes de compra <sup>{project.purchaseOrders.length}</sup></h2>
                    {feedback?.kind === 'dispatch' && here}
                    {project.purchaseOrders.map((po) => (
                      <div
                        key={po.id}
                        role="group"
                        aria-label={po.poNumber}
                        className={`dx-order dx-card ${needsDispatch(po) ? 'dx-warning' : ''}`}
                      >
                        <div className="dx-order-info">
                          <Truck size={21} />
                          <div>
                            <strong>
                              {po.poNumber} · {po.resource.name}
                            </strong>
                            {needsDispatch(po) && (
                              <span>
                                Saldo de {formatQuantity(po.remainingQty, po.resource.unit)} sin despacho pedido
                              </span>
                            )}
                          </div>
                        </div>
                        {!needsDispatch(po) &&
                          (po.dispatchWaStatus === 'PENDING' || po.dispatchWaStatus === 'UNKNOWN' ? (
                            <span className="text-amber-800">
                              {po.dispatchWaStatus === 'PENDING'
                                ? 'WhatsApp en cola'
                                : 'Envío sin confirmar. Revisa WhatsApp antes de reenviar.'}
                              <button
                                type="button"
                                className="ml-2 underline"
                                disabled={busy}
                                onClick={() => onRefresh().catch(() => {})}
                              >
                                Actualizar
                              </button>
                            </span>
                          ) : (
                            <span className="font-medium text-[#157347]">
                              {po.status !== 'OPEN'
                                ? 'Orden cerrada'
                                : po.remainingQty <= 0
                                  ? 'Sin saldo pendiente'
                                  : po.dispatchWaStatus === 'SENT'
                                    ? 'Despacho solicitado · WhatsApp enviado'
                                    : 'Despacho solicitado · Sin envío de WhatsApp registrado'}
                            </span>
                          ))}
                        {po.dispatchWaStatus === 'FAILED' && needsDispatch(po) && (
                          <p role="alert" className="text-red-700">
                            Falló el envío de WhatsApp. Revisa el contacto y la conexión antes de reintentar.
                          </p>
                        )}
                        {canManage &&
                          needsDispatch(po) &&
                          (active?.kind === 'dispatch' && active.order.id === po.id ? (
                            form
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => open({ kind: 'dispatch', project, order: po })}
                              className="dx-action"
                              aria-label="Solicitar despacho"
                            >
                              <span>
                                Solicitar<span className="hidden sm:inline"> despacho</span>
                              </span>{' '}
                              <ArrowUpRight size={17} />
                            </button>
                          ))}
                      </div>
                    ))}
                  </section>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!keeper && (
        <div className="dx-summary">
          <span>
            Obras activas <b>{projects.length}</b>
          </span>
          <span>
            Edificios registrados <b>{totalBuildings}</b>
          </span>
          <span>
            Órdenes de compra sin despacho <b>{pendingDispatches}</b>
          </span>
        </div>
      )}
    </div>
  );
}

function BuildingSection({ project, daysText, wh, busy, canManage, open }: {
  project: ProjectItem;
  daysText: string;
  wh: ReturnType<typeof workingShift>;
  busy: boolean;
  canManage: boolean;
  open: (editor: Editor) => void;
}) {
  const [highlighted, setHighlighted] = useState<string>();
  return (
    <section id={'edificios-' + project.id} tabIndex={-1} aria-label="Edificios" className="dx-plan dx-card">
      {project.buildings.length > 0 ? (
        <BuildingPlan
          buildings={project.buildings}
          highlighted={highlighted}
          onHighlight={setHighlighted}
          onSelect={(building) => {
            const target = document.getElementById('edificio-' + building.id);
            if (target instanceof HTMLDetailsElement) {
              if (target.open) showBuilding(target);
              else target.open = true;
              target.querySelector('summary')?.focus({ preventScroll: true });
            }
          }}
        />
      ) : (
        <div className="dx-blueprint dx-empty">
          <Building2 />
          Sin edificios registrados todavía.
        </div>
      )}
      <div className="dx-buildings">
        <div className="dx-row">
          <h2>Edificios</h2>
          {canManage && (
            <button
              type="button"
              disabled={busy}
              className="dx-icon"
              aria-label="+ Agregar edificio"
              title="Agregar edificio"
              onClick={() => open({ kind: 'building', project })}
            >
              <Plus size={18} />
            </button>
          )}
        </div>
        {project.buildings.map((b) => (
          <div
            key={b.id}
            className="dx-building"
            data-highlight={highlighted === b.id}
            onFocus={() => setHighlighted(b.id)}
            onBlur={() => setHighlighted(undefined)}
            onMouseEnter={() => setHighlighted(b.id)}
            onMouseLeave={() => setHighlighted(undefined)}
          >
            <details
              id={'edificio-' + b.id}
              onToggle={event => {
                if (event.currentTarget.open) showBuilding(event.currentTarget);
              }}
            >
              <summary>
                <Building2 size={22} />
                <span>
                  <strong>{b.name}</strong>
                  <small>
                    {b.floors} {b.floors === 1 ? 'piso' : 'pisos'}
                  </small>
                </span>
                <ChevronRight size={16} />
              </summary>
              <dl>
                <dt>Código</dt>
                <dd>{b.code}</dd>
                <dt>Estado</dt>
                <dd>{b.status === 'ACTIVE' ? 'Activo' : b.status}</dd>
                <dt>Obra</dt>
                <dd>
                  {project.name} · {project.code}
                </dd>
                <dt>Ubicación del edificio</dt>
                <dd><BuildingLocation building={b} /></dd>
                <dt>Horario jornada laboral</dt>
                <dd>
                  {(daysText === 'Lun, Mar, Mié, Jue, Vie' ? 'Lunes a viernes' : daysText)} {wh.start}–{wh.end}
                </dd>
                <dt>Registro</dt>
                <dd>{buildingDate.format(new Date(b.createdAt))}</dd>
                <dt>Actualización</dt>
                <dd>{buildingDate.format(new Date(b.updatedAt))}</dd>
              </dl>
              <p>La bodega y el presupuesto se comparten con toda la obra.</p>
            </details>
            {canManage && (
              <div className="dx-tools">
                <button
                  type="button"
                  disabled={busy}
                  title={`Editar ${b.name}`}
                  aria-label={`Editar ${b.name}`}
                  onClick={() => open({ kind: 'building', project, building: b })}
                >
                  <Pencil size={15} /> Editar
                </button>
                <button
                  type="button"
                  disabled={busy}
                  title={`Eliminar ${b.name}`}
                  aria-label={`Eliminar ${b.name}`}
                  onClick={() => open({ kind: 'delete', project, building: b })}
                >
                  <Trash2 size={15} /> Eliminar
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
