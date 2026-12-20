import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookUser,
  Building2,
  Clock,
  Mail,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  Search,
  StickyNote,
  Tag,
  Trash2,
  SlidersHorizontal,
  Workflow,
  X,
} from 'lucide-react';
import {
  api,
  type AuthUser,
  type ExternalContactItem,
  type ProjectItem,
  type UpsertContactPayload,
} from '../lib/api';
import { reveal } from '../industrial/motion';
import { ViewSkeleton } from '../industrial/ViewSkeleton';
import '../industrial/contacts.css';
import { DropdownSelect } from './DropdownSelect';
import { contactChannels } from '@shared/contact-phone';

interface ContactsPanelProps {
  currentUser: AuthUser;
  projects: ProjectItem[];
  onOpenAutomations?: () => void;
}

const CONTACT_TYPES: Array<{ value: string; label: string; shortLabel: string; category4m: string }> =
  [
    {
      value: 'SUPPLIER',
      label: 'Proveedor de Materiales',
      shortLabel: 'Proveedor',
      category4m: 'MATERIALES',
    },
    {
      value: 'TRANSPORTER',
      label: 'Transportista / Flete',
      shortLabel: 'Transporte',
      category4m: 'MATERIALES',
    },
    {
      value: 'SUBCONTRACTOR',
      label: 'Subcontratista',
      shortLabel: 'Subcontrato',
      category4m: 'MANO_DE_OBRA',
    },
    {
      value: 'EXTERNAL_FOREMAN',
      label: 'Capataz / Jefe de Cuadrilla',
      shortLabel: 'Capataz',
      category4m: 'MANO_DE_OBRA',
    },
    {
      value: 'MACHINERY_RENTAL',
      label: 'Arriendo de Maquinaria',
      shortLabel: 'Maquinaria',
      category4m: 'MAQUINARIA',
    },
    {
      value: 'ITO',
      label: 'Inspección Técnica (ITO)',
      shortLabel: 'ITO',
      category4m: 'METODO',
    },
    {
      value: 'SPECIALIST',
      label: 'Proyectista / Calculista',
      shortLabel: 'Proyectista',
      category4m: 'METODO',
    },
    {
      value: 'CLIENT_MANDANTE',
      label: 'Mandante / Inmobiliaria',
      shortLabel: 'Mandante',
      category4m: 'METODO',
    },
    {
      value: 'UTILITY_PERMITS',
      label: 'Organismos y Servicios',
      shortLabel: 'Organismos',
      category4m: 'METODO',
    },
    {
      value: 'HSE_EMERGENCY',
      label: 'Mutualidad / Emergencias HSE',
      shortLabel: 'HSE',
      category4m: 'MANO_DE_OBRA',
    },
  ];

const CHANNEL_LABEL: Record<'CALL' | 'WHATSAPP' | 'EMAIL', string> = {
  CALL: 'Llamada telefónica primero',
  WHATSAPP: 'WhatsApp primero',
  EMAIL: 'Correo electrónico primero',
};

const EMPTY_FORM: UpsertContactPayload = {
  projectId: '',
  name: '',
  company: '',
  contactType: 'SUPPLIER',
  specialty: '',
  roleLabel: '',
  phone: '',
  email: '',
  preferredChannel: 'CALL',
  slaMinutes: 30,
  erpSupplierMatch: '',
  agentNotes: '',
};

type SmartFilter = 'ALL' | 'PENDING_PO' | 'ACTIVE_MISSIONS';

function searchable(value: string) {
  return value.toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getShortTypeLabel(contactType: string): string {
  return CONTACT_TYPES.find((t) => t.value === contactType)?.shortLabel || contactType;
}

export function ContactsPanel({
  currentUser,
  projects,
  onOpenAutomations,
}: ContactsPanelProps) {
  const [contacts, setContacts] = useState<ExternalContactItem[]>([]);
  const [loading, setLoading] = useState(true);
  const initialLoad = loading && contacts.length === 0;
  const withCount = (label: string, count: number) => initialLoad ? label : `${label} (${count})`;
  const [error, setError] = useState<string | null>(null);
  const [showChannelErrors, setShowChannelErrors] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [smartFilter, setSmartFilter] = useState<SmartFilter>('ALL');
  const [selectedType, setSelectedType] = useState<string>('');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filters = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const initialForm = useRef(EMPTY_FORM);
  const [search, setSearch] = useState<string>('');

  const [drawerMode, setDrawerMode] = useState<'profile' | 'form' | null>(null);
  const [activeContact, setActiveContact] = useState<ExternalContactItem | null>(null);
  const [form, setForm] = useState<UpsertContactPayload>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const canWriteGlobal =
    currentUser.tenantRole === 'TENANT_ADMIN' ||
    currentUser.tenantRole === 'OPERATIONS_MANAGER';

  const canWrite = (id?: string | null) => canWriteGlobal ||
    currentUser.projectRoles.some(r => r.projectId === id && r.role !== 'AUDITOR_ITO');
  const writableProjects = projects.filter(p => canWrite(p.id));
  const canWriteAny = canWriteGlobal || writableProjects.length > 0;

  const loadContacts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.listContacts();
      setContacts(list);
      setActiveContact((curr) => (curr ? list.find((c) => c.id === curr.id) || null : null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el directorio.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadContacts();
  }, [loadContacts]);

  const counts = useMemo(() => {
    const byType: Record<string, number> = {};
    let pendingPo = 0;
    let activeMissions = 0;

    for (const c of contacts) {
      byType[c.contactType] = (byType[c.contactType] || 0) + 1;
      if (c.linkedOpenPos.some((po) => !po.dispatchRequested)) {
        pendingPo += 1;
      }
      if (c.activeMissionsCount > 0) {
        activeMissions += 1;
      }
    }

    return { byType, pendingPo, activeMissions };
  }, [contacts]);

  const deferredSearch = useDeferredValue(search);

  const visibleContacts = useMemo(() => {
    const q = searchable(deferredSearch.trim());
    const digits = /^[+()\d\s-]+$/.test(q) ? q.replace(/\D/g, '') : '';
    return contacts
      .filter((c) => {
        if (smartFilter === 'PENDING_PO' && !c.linkedOpenPos.some((po) => !po.dispatchRequested)) {
          return false;
        }
        if (smartFilter === 'ACTIVE_MISSIONS' && c.activeMissionsCount === 0) {
          return false;
        }
        if (selectedType && c.contactType !== selectedType) {
          return false;
        }
        if (selectedProjectId && c.projectId !== selectedProjectId && c.projectId !== null) {
          return false;
        }
        if (q) {
          if (digits && c.phone?.replace(/\D/g, '').includes(digits)) return true;
          const fields = [c.name, c.company, c.specialty, c.roleLabel, c.phone, c.email,
            c.erpSupplierMatch, c.contactTypeLabel, c.projectName, c.projectCode];
          if (!searchable(fields.join(' ')).includes(q)) return false;
        }
        return true;
      })
      .toSorted((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [contacts, smartFilter, selectedType, selectedProjectId, deferredSearch]);

  const filterLabels = [
    smartFilter === 'PENDING_PO' ? 'OC sin despacho' : smartFilter === 'ACTIVE_MISSIONS' ? 'En seguimiento' : '',
    selectedType && getShortTypeLabel(selectedType),
    selectedProjectId && projects.find(p => p.id === selectedProjectId)?.name,
  ].filter(Boolean);
  const filtered = !!(filterLabels.length || search);

  useLayoutEffect(() => {
    if (filtersOpen) return reveal(filters.current);
  }, [filtersOpen]);

  useLayoutEffect(() => {
    const dialog = drawer.current;
    if (!dialog) return;
    if (!drawerMode) {
      dialog.close();
      return;
    }
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    dialog.querySelector<HTMLElement>(drawerMode === 'profile' ? 'button' : 'h3')?.focus({ preventScroll: true });
    return reveal(dialog, 'panel');
  }, [drawerMode]);

  function clearFilters() {
    setSmartFilter('ALL');
    setSelectedType('');
    setSelectedProjectId('');
    setSearch('');
    searchInput.current?.focus();
  }

  function closeDrawer(back = false) {
    if (saving) return;
    if (drawerMode === 'form' && JSON.stringify(form) !== JSON.stringify(initialForm.current) &&
      !window.confirm('¿Descartar los cambios sin guardar?')) return;
    setError(null);
    setDrawerMode(back && activeContact ? 'profile' : null);
  }

  function openProfile(item: ExternalContactItem) {
    setNotice(null);
    setActiveContact(item);
    setDrawerMode('profile');
  }

  function openCreateForm() {
    setNotice(null);
    setShowChannelErrors(false);
    setActiveContact(null);
    initialForm.current = {
      ...EMPTY_FORM,
      contactType: selectedType || 'SUPPLIER',
      projectId: canWrite(selectedProjectId) ? selectedProjectId || '' : writableProjects[0]?.id || '',
    };
    setForm(initialForm.current);
    setDrawerMode('form');
  }

  function openEditForm(item: ExternalContactItem) {
    if (!canWrite(item.projectId)) return;
    setNotice(null);
    setShowChannelErrors(true);
    setActiveContact(item);
    initialForm.current = {
      projectId: item.projectId || '',
      name: item.name,
      company: item.company || '',
      contactType: item.contactType,
      specialty: item.specialty || '',
      roleLabel: item.roleLabel || '',
      phone: item.phone || '',
      email: item.email || '',
      preferredChannel: item.preferredChannel || 'CALL',
      slaMinutes: item.slaMinutes || 30,
      erpSupplierMatch: item.erpSupplierMatch || '',
      agentNotes: item.agentNotes || '',
    };
    setForm(initialForm.current);
    setDrawerMode('form');
  }

  const channels = contactChannels(form);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setShowChannelErrors(true);
    if (channels.phoneError || channels.emailError) {
      drawer.current?.querySelector<HTMLInputElement>(channels.phoneError ? 'input[type="tel"]' : 'input[type="email"]')?.focus();
      return;
    }
    setSaving(true);
    setNotice(null);
    setError(null);

    const payload: UpsertContactPayload = {
      projectId: form.projectId && form.projectId.trim() ? form.projectId : null,
      name: form.name.trim(),
      company: form.company?.trim() || null,
      contactType: form.contactType,
      specialty: form.specialty?.trim() || null,
      roleLabel: form.roleLabel?.trim() || null,
      phone: channels.phone,
      email: channels.email,
      preferredChannel: channels.preferredChannel,
      slaMinutes: Number(form.slaMinutes) || 30,
      erpSupplierMatch: form.erpSupplierMatch?.trim() || form.company?.trim() || null,
      agentNotes: form.agentNotes?.trim() || null,
    };

    try {
      if (activeContact) {
        setActiveContact(await api.updateContact(activeContact.id, payload));
        setNotice(`Contacto "${payload.name}" actualizado.`);
        await loadContacts();
        setDrawerMode('profile');
      } else {
        await api.createContact(payload);
        setNotice(`Contacto "${payload.name}" agregado a tu directorio.`);
        setDrawerMode(null);
        await loadContacts();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el contacto.');
      if (drawer.current) drawer.current.scrollTop = 0;
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove(item: ExternalContactItem) {
    if (!canWrite(item.projectId)) return;
    if (!window.confirm(`¿Quitar a "${item.name}" de tus contactos?`)) return;
    try {
      await api.deleteContact(item.id);
      setNotice(`Contacto "${item.name}" eliminado del directorio.`);
      if (activeContact?.id === item.id) {
        setDrawerMode(null);
        setActiveContact(null);
      }
      await loadContacts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar el contacto.');
    }
  }

  const feedback = (
    <>
      {notice && (
        <div role="status" className="px-4 py-2.5 rounded-[8px] bg-[#EDF7F1] border border-[#B7E1C8] text-[#157347] text-[13.5px] flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Cerrar aviso">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="px-4 py-2.5 rounded-[8px] bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318] text-[13.5px] flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Cerrar error">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

    </>
  );

  return (
    <div className="space-y-4">
      {!drawerMode && feedback}
      <section className="dx-directory bg-white border border-[#E2E0D8] rounded-[12px]">
        <div className="dx-contact-toolbar">
          <div className="relative">
            <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInput}
              type="search"
              aria-label="Buscar contactos"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Nombre o teléfono"
              className="w-full h-11 pl-9 pr-2 bg-[#F6F5F1] border border-[#E2E0D8] text-[14px]"
            />
          </div>
          <button
            type="button"
            aria-expanded={filtersOpen}
            aria-controls="contact-filters"
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            <SlidersHorizontal size={16} />
            Filtros{filterLabels.length ? ' (' + filterLabels.length + ')' : ''}
          </button>
          {onOpenAutomations && (
            <button type="button" onClick={onOpenAutomations} aria-label="Reglas automáticas">
              <Workflow size={16} /> <span>Reglas<span className="max-sm:hidden"> automáticas</span></span>
            </button>
          )}
          {canWriteAny && (
            <button type="button" className="dx-action" onClick={openCreateForm}>
              <Plus size={17} /> Crear contacto
            </button>
          )}
        </div>

        <div id="contact-filters" ref={filters} hidden={!filtersOpen}
          className="dx-contact-filters" role="group" aria-label="Filtros de contactos">
          <div>
            <label htmlFor="filter-activity">Seguimiento</label>
            <DropdownSelect
              fullWidth id="filter-activity" ariaLabel="Seguimiento"
              value={smartFilter} onChange={(value) => setSmartFilter(value as SmartFilter)}
              options={[
                { value: 'ALL', label: 'Todos los contactos' },
                { value: 'PENDING_PO', label: withCount('OC sin despacho', counts.pendingPo) },
                { value: 'ACTIVE_MISSIONS', label: withCount('En seguimiento', counts.activeMissions) },
              ]}
            />
          </div>
          <div>
            <label htmlFor="filter-type">Etiqueta</label>
            <DropdownSelect
              fullWidth id="filter-type" ariaLabel="Filtrar por etiqueta"
              value={selectedType} onChange={setSelectedType}
              options={[
                { value: '', label: 'Todas las etiquetas' },
                ...CONTACT_TYPES.map(t => ({ value: t.value, label: withCount(t.label, counts.byType[t.value] || 0) })),
              ]}
            />
          </div>
          {projects.length > 0 && (
            <div>
              <label htmlFor="filter-project">Obra</label>
              <DropdownSelect
                fullWidth id="filter-project" ariaLabel="Filtrar por obra"
                value={selectedProjectId} onChange={setSelectedProjectId}
                options={[
                  { value: '', label: 'Todas las obras' },
                  ...projects.map(p => ({ value: p.id, label: p.name + ' (' + p.code + ')' })),
                ]}
              />
            </div>
          )}
        </div>

        {initialLoad ? (
          <ViewSkeleton view="contact-list" label="Cargando contactos…" />
        ) : <>
          <div className="dx-contact-result">
            <div role="status">
              <strong>{visibleContacts.length} {visibleContacts.length === 1 ? 'contacto' : 'contactos'}</strong>
              {filterLabels.length > 0 && <span> · {filterLabels.join(' · ')}</span>}
              {selectedProjectId && <p>Incluye los contactos compartidos entre obras.</p>}
            </div>
            {filtered && (
              <button type="button" onClick={clearFilters}>
                <X size={15} /> Limpiar filtro
              </button>
            )}
          </div>

          {visibleContacts.length === 0 ? (
            <div className="px-4 py-9 text-center space-y-2.5">
              <BookUser className="w-9 h-9 text-[#9CA3AF] mx-auto" strokeWidth={1.5} />
              <div className="text-[15px] font-medium text-[#17191C]">
                No hay contactos en esta vista
              </div>
              <p className="text-[13px] text-[#6B7280] max-w-sm mx-auto">
                {filtered ? 'Prueba otra búsqueda o limpia los filtros para ver el directorio completo.'
                  : canWriteAny ? 'Crea el primer contacto para empezar a coordinar los despachos.'
                  : 'Aún no hay contactos asociados a tus obras.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="dx-contacts w-full table-fixed text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E0D8] text-[12px] font-medium text-[#6B7280]">
                    <th className="py-2.5 pl-5 pr-3 w-[37%]">Nombre y empresa</th>
                    <th className="py-2.5 px-3 hidden sm:table-cell w-[27%]">Correo electrónico</th>
                    <th className="py-2.5 px-3 w-[18%]">Teléfono</th>
                    <th className="py-2.5 pl-3 pr-5 text-right w-[18%]">Etiqueta</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleContacts.map((c) => {
                    const hasPendingPo = c.linkedOpenPos.some((po) => !po.dispatchRequested);
                    const isSelected = activeContact?.id === c.id && drawerMode !== null;

                    return (
                      <tr
                        key={c.id}
                        onClick={(event) => {
                          event.currentTarget.querySelector('button')?.focus({ preventScroll: true });
                          openProfile(c);
                        }}
                        className={`group cursor-pointer border-b border-[#F3F2EE] last:border-b-0 transition-colors ${
                          isSelected ? 'bg-[#EBF0FA]/65' : 'hover:bg-[#FAF9F6]'
                        }`}
                      >
                        {/* Nombre + Empresa + Avatar circular */}
                        <td className="py-3 pl-5 pr-3">
                          <button type="button" aria-haspopup="dialog" aria-label={'Ver contacto ' + c.name}
                            className="w-full min-h-11 flex items-center gap-3 min-w-0 text-left rounded-md">
                            <span className="dx-avatar w-9 h-9 flex items-center justify-center text-[13px] font-semibold shrink-0 select-none">
                              {getInitials(c.name)}
                            </span>
                            <span className="min-w-0">
                              <span className="block text-[14px] font-medium text-[#17191C] truncate">
                                {c.name}
                              </span>
                              <span className="block text-[12px] text-[#6B7280] truncate">
                                {[c.company, c.specialty].filter(Boolean).join(' · ') ||
                                  c.roleLabel ||
                                  c.contactTypeLabel}
                              </span>
                            </span>
                          </button>
                        </td>

                        {/* Correo */}
                        <td className="py-3 px-3 hidden sm:table-cell">
                          <span className="text-[13px] text-[#4B525E] font-numeric truncate block">
                            {c.email || '—'}
                          </span>
                          {contactChannels(c).emailError && <p className="text-xs text-red-800">Corregir correo</p>}
                        </td>

                        {/* Teléfono */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className="text-[13px] text-[#4B525E] font-numeric">
                            {c.phone || <>
                              <span className="block truncate sm:hidden">{c.email || '—'}</span>
                              <span className="hidden sm:inline">—</span>
                            </>}
                          </span>
                          {contactChannels(c).phoneError && <p className="text-xs text-red-800">Corregir teléfono</p>}
                        </td>

                        {/* Etiqueta + Acciones discretas al hacer hover */}
                        <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {hasPendingPo && (
                              <span
                                title="Tiene orden de compra abierta sin despacho"
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FDF3EC] border border-[#F5CBB0] text-[#B84A0E] text-[11px] font-semibold"
                              >
                                <AlertCircle className="w-3 h-3" strokeWidth={2} />
                                OC
                              </span>
                            )}

                            <span className="px-2.5 py-0.5 rounded-full bg-[#F6F5F1] border border-[#E2E0D8] text-[#4B525E] text-[11.5px] font-medium group-hover:hidden group-focus-within:hidden">
                              {getShortTypeLabel(c.contactType)}
                            </span>

                            {canWrite(c.projectId) ? (
                              <div className="hidden group-hover:inline-flex group-focus-within:inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  title="Editar contacto"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openEditForm(c);
                                  }}
                                  className="w-8 h-8 rounded-full hover:bg-[#EBF0FA] text-[#4B525E] hover:text-[#1C3D8C] inline-flex items-center justify-center"
                                >
                                  <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />
                                </button>
                                <button
                                  type="button"
                                  title="Eliminar contacto"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleRemove(c);
                                  }}
                                  className="w-8 h-8 rounded-full hover:bg-[#FEF3F2] text-[#4B525E] hover:text-[#B42318] inline-flex items-center justify-center"
                                >
                                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                </button>
                              </div>
                            ) : (
                              <span className="hidden group-hover:inline-block group-focus-within:inline-block px-2.5 py-0.5 rounded-full bg-[#F6F5F1] border border-[#E2E0D8] text-[#4B525E] text-[11.5px] font-medium">
                                {getShortTypeLabel(c.contactType)}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>}
      </section>

      <dialog
        ref={drawer}
        className="dx-contact-drawer"
        aria-labelledby="contact-title"
        onCancel={(event) => { event.preventDefault(); closeDrawer(); }}
        onClick={(event) => { if (event.target === event.currentTarget) closeDrawer(); }}
      >
          <div className="flex flex-col min-h-full">
            {/* MODO PERFIL (FICHA ESTILO GOOGLE CONTACTS) */}
            {drawerMode === 'profile' && activeContact && (
              <>
                <div className="px-4 py-2 border-b border-[#EFEDE7] flex items-center justify-between sticky top-0 bg-white z-10">
                  <button
                    type="button"
                    onClick={() => closeDrawer()}
                    className="h-8 px-2.5 -ml-2 rounded-full hover:bg-[#F6F5F1] text-[#4B525E] text-[13px] font-medium inline-flex items-center gap-1.5"
                  >
                    <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
                    Volver
                  </button>

                  {canWrite(activeContact.projectId) && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditForm(activeContact)}
                        className="h-9 px-4 rounded-full bg-[#1C3D8C] hover:bg-[#153070] text-white text-[13px] font-medium inline-flex items-center gap-1.5"
                      >
                        <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemove(activeContact)}
                        title="Eliminar contacto"
                        className="w-9 h-9 rounded-full hover:bg-[#FEF3F2] text-[#6B7280] hover:text-[#B42318] inline-flex items-center justify-center"
                      >
                        <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                      </button>
                    </div>
                  )}
                </div>

                <div className="p-4 space-y-5 flex-1">
                  {feedback}
                  <div className="flex items-center gap-4">
                    <span className="dx-avatar w-14 h-14 flex items-center justify-center text-[19px] font-semibold shrink-0">
                      {getInitials(activeContact.name)}
                    </span>
                    <div className="min-w-0">
                      <h3 id="contact-title" tabIndex={-1} className="text-[20px] font-semibold text-[#17191C] leading-snug">
                        {activeContact.name}
                      </h3>
                      {(activeContact.roleLabel || activeContact.company) && (
                        <p className="text-[13.5px] text-[#4B525E] mt-0.5">
                          {[activeContact.roleLabel, activeContact.company]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EBF0FA] border border-[#C5D4F2] text-[#1C3D8C] text-[12px] font-medium">
                          <Tag className="w-3 h-3" strokeWidth={1.75} />
                          {activeContact.contactTypeLabel}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F6F5F1] border border-[#E2E0D8] text-[#4B525E] text-[12px]">
                          <Building2 className="w-3 h-3" strokeWidth={1.75} />
                          {activeContact.projectName || 'Todas las obras'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Tarjeta: Detalles de contacto */}
                  <div className="rounded-[10px] bg-[#FAF9F6] border border-[#E2E0D8] p-4 space-y-3">
                    <div className="text-[12.5px] font-semibold text-[#4B525E]">
                      Detalles de contacto
                    </div>

                    <div className="space-y-2.5 text-[14px]">
                      <div className="flex flex-wrap items-center gap-3">
                        <Phone className="w-4 h-4 text-[#6B7280] shrink-0" strokeWidth={1.75} />
                        <span className="font-numeric text-[#17191C]">
                          {activeContact.phone || 'Sin teléfono registrado'}
                        </span>
                        {activeContact.phone && (
                          <span className="inline-flex items-center gap-1 text-[11.5px] text-[#157347] bg-[#EDF7F1] px-2 py-0.5 rounded-full">
                            <MessageSquare className="w-3 h-3" />
                            WhatsApp
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3">
                        <Mail className="w-4 h-4 text-[#6B7280] shrink-0" strokeWidth={1.75} />
                        <span className="font-numeric text-[#17191C] break-all">
                          {activeContact.email || 'Sin correo electrónico'}
                        </span>
                      </div>

                      <div className="flex items-center gap-3">
                        <Clock className="w-4 h-4 text-[#6B7280] shrink-0" strokeWidth={1.75} />
                        <span className="text-[13.5px] text-[#4B525E]">
                          {CHANNEL_LABEL[activeContact.preferredChannel]} · Espera{' '}
                          <strong className="font-numeric text-[#17191C]">
                            {activeContact.slaMinutes} min
                          </strong>{' '}
                          antes de cambiar canal
                        </span>
                      </div>

                      {activeContact.specialty && (
                        <div className="flex items-center gap-3">
                          <Tag className="w-4 h-4 text-[#6B7280] shrink-0" strokeWidth={1.75} />
                          <span className="text-[13.5px] text-[#17191C]">
                            Especialidad · <strong>{activeContact.specialty}</strong>
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Tarjeta: Órdenes de compra vinculadas */}
                  <div className="rounded-[10px] border border-[#E2E0D8] p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-semibold text-[#4B525E]">
                        Órdenes de compra vinculadas ({activeContact.linkedOpenPos.length})
                      </span>
                      {activeContact.erpSupplierMatch && (
                        <span className="text-[11.5px] text-[#6B7280] font-numeric">
                          Proveedor ERP · {activeContact.erpSupplierMatch}
                        </span>
                      )}
                    </div>

                    {activeContact.linkedOpenPos.length === 0 ? (
                      <p className="text-[13px] text-[#6B7280]">
                        Sin órdenes abiertas asociadas por nombre de proveedor.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {activeContact.linkedOpenPos.map((po) => (
                          <div
                            key={po.id}
                            className={`p-3 rounded-[8px] border text-[13px] ${
                              !po.dispatchRequested
                                ? 'bg-[#FDF3EC] border-[#F5CBB0] text-[#B84A0E]'
                                : 'bg-[#EDF7F1] border-[#B7E1C8] text-[#157347]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 font-semibold">
                              <span className="font-numeric">{po.poNumber}</span>
                              <span className="text-[11.5px]">
                                {!po.dispatchRequested ? 'Sin despacho pedido' : 'En tránsito'}
                              </span>
                            </div>
                            <div className="text-[#17191C] mt-0.5">
                              {po.resourceName} · Saldo{' '}
                              <span className="font-numeric font-medium">
                                {po.remainingQty.toLocaleString('es-CL')} {po.unit}
                              </span>
                            </div>
                            <div className="text-[12px] text-[#4B525E] mt-0.5">
                              {po.projectName}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Tarjeta: Notas para Destraba */}
                  <div className="rounded-[10px] border border-[#E2E0D8] p-4 space-y-2">
                    <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[#4B525E]">
                      <StickyNote className="w-4 h-4 text-[#6B7280]" strokeWidth={1.75} />
                      Contexto e instrucciones al contactarlo
                    </div>
                    <p className="text-[13.5px] text-[#17191C] leading-relaxed">
                      {activeContact.agentNotes ||
                        'Sin notas operativas registradas. Edita el contacto para agregar horarios de planta o instrucciones de despacho.'}
                    </p>
                  </div>

                  {onOpenAutomations && (
                    <button
                      type="button"
                      onClick={() => {
                        setDrawerMode(null);
                        onOpenAutomations();
                      }}
                      className="w-full h-10 rounded-[8px] border border-[#C5D4F2] bg-[#EBF0FA]/60 hover:bg-[#EBF0FA] text-[#1C3D8C] text-[13.5px] font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <Workflow className="w-4 h-4" strokeWidth={1.75} />
                      Configurar seguimiento automático
                    </button>
                  )}
                </div>
              </>
            )}

            {/* MODO FORMULARIO (CREAR O EDITAR CONTACTO) */}
            {drawerMode === 'form' && (
              <>
                <div className="px-4 py-2 border-b border-[#E2E0D8] flex items-center justify-between sticky top-0 bg-white z-10">
                  <div className="flex items-center gap-2.5">
                    {activeContact && (
                      <button
                        type="button"
                        onClick={() => closeDrawer(true)}
                        disabled={saving}
                        className="dx-icon"
                        title="Volver al perfil"
                      >
                        <ArrowLeft className="w-4 h-4" />
                      </button>
                    )}
                    <h3 id="contact-title" tabIndex={-1} className="text-[17px] font-semibold text-[#17191C]">
                      {activeContact ? 'Editar contacto' : 'Crear contacto'}
                    </h3>
                  </div>

                  <button
                    type="button"
                    onClick={() => closeDrawer()}
                    disabled={saving}
                    aria-label="Cerrar formulario"
                    className="dx-icon"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <form onSubmit={handleSubmit} onInvalid={() => setShowChannelErrors(true)} className="px-4 pt-4 space-y-5 flex-1">
                  {feedback}
                  <div className="flex items-center gap-4">
                    <span className="dx-avatar w-14 h-14 flex items-center justify-center text-[19px] font-semibold shrink-0">
                      {getInitials(form.name || 'NC')}
                    </span>
                    <div className="text-[13px] text-[#6B7280]">
                      Ingresa un nombre y al menos un teléfono o correo. Las reglas automáticas usarán estos datos.
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="sm:col-span-2">
                      <label htmlFor="contact-name" className="block text-[12.5px] font-medium text-[#4B525E] mb-1">
                        Nombre completo *
                      </label>
                      <input
                        id="contact-name"
                        required
                        value={form.name}
                        onChange={(e) => setForm({ ...form, name: e.target.value })}
                        placeholder="Ej. Roberto Aguilera"
                        className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] focus:border-[#1C3D8C] text-[14px] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label htmlFor="contact-phone" className="block text-[12.5px] font-medium text-[#4B525E] mb-1">
                        Teléfono (Llamada / WhatsApp)
                      </label>
                      <input
                        id="contact-phone"
                        type="tel"
                        aria-label="Teléfono"
                        aria-invalid={showChannelErrors && !!channels.phoneError}
                        aria-describedby="contact-phone-error"
                        value={form.phone || ''}
                        onChange={(e) => setForm({ ...form, phone: e.target.value })}
                        placeholder="+56912345678"
                        className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] focus:border-[#1C3D8C] text-[14px] font-numeric focus:outline-none"
                      />
                      {showChannelErrors && channels.phoneError &&
                        <p id="contact-phone-error" role="alert" className="text-xs text-red-800 mt-1">{channels.phoneError}</p>}
                    </div>

                    <div>
                      <label htmlFor="contact-email" className="block text-[12.5px] font-medium text-[#4B525E] mb-1">
                        Correo electrónico
                      </label>
                      <input
                        id="contact-email"
                        type="email"
                        aria-label="Correo electrónico"
                        aria-invalid={showChannelErrors && !!channels.emailError}
                        aria-describedby="contact-email-error"
                        value={form.email || ''}
                        onChange={(e) => setForm({ ...form, email: e.target.value })}
                        placeholder="despacho@proveedor.cl"
                        className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] focus:border-[#1C3D8C] text-[14px] font-numeric focus:outline-none"
                      />
                      {showChannelErrors && channels.emailError &&
                        <p id="contact-email-error" role="alert" className="text-xs text-red-800 mt-1">{channels.emailError}</p>}
                    </div>

                    <div>
                      <label htmlFor="contact-company" className="block text-[12.5px] font-medium text-[#4B525E] mb-1">
                        Empresa / Razón social
                      </label>
                      <input
                        id="contact-company"
                        value={form.company || ''}
                        onChange={(e) => setForm({ ...form, company: e.target.value })}
                        placeholder="Ej. AceroSur SpA"
                        className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] focus:border-[#1C3D8C] text-[14px] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label htmlFor="contact-role" className="block text-[12.5px] font-medium text-[#4B525E] mb-1">
                        Cargo o referencia
                      </label>
                      <input
                        id="contact-role"
                        value={form.roleLabel || ''}
                        onChange={(e) => setForm({ ...form, roleLabel: e.target.value })}
                        placeholder="Ej. Jefe de Despacho"
                        className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] focus:border-[#1C3D8C] text-[14px] focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label htmlFor="contact-type" className="block text-[12.5px] font-medium text-[#4B525E] mb-1">
                        Etiqueta (Tipo de contacto en obra)
                      </label>
                      <DropdownSelect
                        id="contact-type"
                        fullWidth
                        ariaLabel="Etiqueta de contacto"
                        value={form.contactType}
                        options={CONTACT_TYPES.map((t) => ({ value: t.value, label: t.label }))}
                        onChange={(val) => setForm({ ...form, contactType: val })}
                      />
                    </div>

                    <div>
                      <label htmlFor="contact-specialty" className="block text-[12.5px] font-medium text-[#4B525E] mb-1">
                        Especialidad / Insumo
                      </label>
                      <input
                        id="contact-specialty"
                        value={form.specialty || ''}
                        onChange={(e) => setForm({ ...form, specialty: e.target.value })}
                        placeholder="Ej. Acero A630, Hormigón H30"
                        className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] focus:border-[#1C3D8C] text-[14px] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label htmlFor="contact-sla" className="block text-[12.5px] font-medium text-[#4B525E] mb-1">
                        Espera entre canales (min)
                      </label>
                      <input
                        id="contact-sla"
                        type="number"
                        min={5}
                        max={720}
                        value={form.slaMinutes}
                        onChange={(e) =>
                          setForm({ ...form, slaMinutes: Number(e.target.value) || 30 })
                        }
                        className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] focus:border-[#1C3D8C] text-[14px] font-numeric focus:outline-none"
                      />
                    </div>

                    <div>
                      <label htmlFor="contact-channel" className="block text-[12.5px] font-medium text-[#4B525E] mb-1">
                        Canal preferido
                      </label>
                      <DropdownSelect
                        id="contact-channel"
                        fullWidth
                        ariaLabel="Canal preferido"
                        value={channels.preferredChannel}
                        options={[
                          { value: 'CALL', label: 'Llamada primero' },
                          { value: 'WHATSAPP', label: 'WhatsApp primero' },
                          { value: 'EMAIL', label: 'Correo primero' },
                        ].filter(option => option.value === 'EMAIL' ? !!channels.email : !!channels.phone || !channels.email)}
                        onChange={(val) =>
                          setForm({
                            ...form,
                            preferredChannel: val as 'CALL' | 'WHATSAPP' | 'EMAIL',
                          })
                        }
                      />
                    </div>

                    <div>
                      <label htmlFor="contact-project" className="block text-[12.5px] font-medium text-[#4B525E] mb-1">
                        Obra asignada
                      </label>
                      <DropdownSelect
                        id="contact-project"
                        fullWidth
                        ariaLabel="Obra asignada"
                        value={form.projectId || ''}
                        options={[
                          ...(canWriteGlobal
                            ? [{ value: '', label: 'Todas las obras' }]
                            : []),
                          ...writableProjects.map((p) => ({
                            value: p.id,
                            label: `${p.name} (${p.code})`,
                          })),
                        ]}
                        onChange={(val) => setForm({ ...form, projectId: val })}
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label htmlFor="contact-supplier" className="block text-[12.5px] font-medium text-[#4B525E] mb-1">
                        Nombre en Órdenes de Compra (cruce automático)
                      </label>
                      <input
                        id="contact-supplier"
                        value={form.erpSupplierMatch || ''}
                        onChange={(e) => setForm({ ...form, erpSupplierMatch: e.target.value })}
                        placeholder="Ej. Proveedor Acero A630-420H"
                        className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] focus:border-[#1C3D8C] text-[14px] focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label htmlFor="contact-notes" className="block text-[12.5px] font-medium text-[#4B525E] mb-1">
                        Notas e instrucciones para dextraba
                      </label>
                      <textarea
                        id="contact-notes"
                        rows={3}
                        value={form.agentNotes || ''}
                        onChange={(e) => setForm({ ...form, agentNotes: e.target.value })}
                        placeholder="Ej. Despacha hasta las 16:00; pedir patente de camión y número de guía."
                        className="w-full p-3 rounded-[6px] border border-[#C8C5BA] focus:border-[#1C3D8C] text-[13.5px] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="dx-contact-actions flex items-center justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={() => closeDrawer(true)}
                      disabled={saving}
                      className="h-10 px-4 rounded-full border border-[#C8C5BA] text-[13.5px] font-medium text-[#4B525E] hover:text-[#17191C]"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="h-10 px-5 rounded-full bg-[#1C3D8C] hover:bg-[#153070] text-white text-[13.5px] font-medium disabled:opacity-60"
                    >
                      {saving ? 'Guardando...' : 'Guardar'}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
      </dialog>
    </div>
  );
}
