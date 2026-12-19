import { FilterField, matchesQuery } from '../industrial/FilterField';
import { reveal } from '../industrial/motion';
import { Fragment, useState, useLayoutEffect, useRef } from 'react';
import { Bell, Eye, EyeOff, MessageSquare, PhoneCall, UserPlus } from 'lucide-react';
import {
  api,
  PROJECT_ROLE_TEXT,
  TENANT_ROLE_TEXT,
  type AuthUser,
  type ProjectItem,
  type TenantUserItem,
  type UserNotificationRule,
} from '../lib/api';

const NOTIFICATION_EVENTS: Array<{
  type: UserNotificationRule['eventType'];
  label: string;
}> = [
  { type: 'HSE_CRITICAL', label: 'Seguridad crítica (HSE)' },
  { type: 'STOCK_SHORTAGE', label: 'Quiebre bodega / OC' },
  { type: 'SCHEDULE_BLOCKER', label: 'Traba / atraso de partida' },
  { type: 'DECISION_APPROVED', label: 'Decisión aprobada (folio)' },
];

interface UsersPanelProps {
  currentUser: AuthUser;
  users: TenantUserItem[];
  projects: ProjectItem[];
  onRefresh: () => Promise<void>;
}

const PROJECT_ROLE_OPTIONS = Object.entries(PROJECT_ROLE_TEXT);

export function UsersPanel({ currentUser, users, projects, onRefresh }: UsersPanelProps) {
  const canCreate =
    currentUser.tenantRole === 'TENANT_ADMIN' ||
    currentUser.tenantRole === 'OPERATIONS_MANAGER';
  const canEditRoles = currentUser.tenantRole === 'TENANT_ADMIN';

  const [editing, setEditing] = useState<TenantUserItem | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [tenantRole, setTenantRole] = useState<'TENANT_ADMIN' | 'OPERATIONS_MANAGER' | 'MEMBER'>('MEMBER');
  const [projectId, setProjectId] = useState(projects[0]?.id || '');
  const [projectRole, setProjectRole] = useState('FIELD_CHIEF');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [editingPhoneId, setEditingPhoneId] = useState<string | null>(null);
  const [phoneDraft, setPhoneDraft] = useState('');
  const [notifOpenUserId, setNotifOpenUserId] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const visible = users.filter(u => matchesQuery(query, [
    u.fullName, u.email, u.phone, TENANT_ROLE_TEXT[u.tenantRole],
    ...u.projectRoles.flatMap(r => [r.projectName, PROJECT_ROLE_TEXT[r.role]]),
  ]));
  useLayoutEffect(() => {
    if (!showForm) return;
    form.current?.querySelector('input')?.focus({ preventScroll: true });
    return reveal(form.current);
  }, [showForm]);

  function hasRule(
    u: TenantUserItem,
    eventType: UserNotificationRule['eventType'],
    channel: 'WHATSAPP' | 'CALL',
  ): boolean {
    return Boolean(
      u.notificationRules?.some(
        (r) => r.eventType === eventType && r.channel === channel && r.enabled,
      ),
    );
  }

  async function handleToggleNotification(
    u: TenantUserItem,
    eventType: UserNotificationRule['eventType'],
    channel: 'WHATSAPP' | 'CALL',
  ) {
    setBusy(true);
    setMessage(null);
    const nextEnabled = !hasRule(u, eventType, channel);
    try {
      await api.updateUserNotifications(u.id, [{ eventType, channel, enabled: nextEnabled }]);
      await onRefresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudo guardar la regla.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePhone(userId: string) {
    setBusy(true);
    setMessage(null);
    try {
      await api.updateUserRoles(userId, { phone: phoneDraft.trim() || null });
      setEditingPhoneId(null);
      await onRefresh();
      setMessage('Teléfono actualizado correctamente.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudo actualizar el teléfono.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await api.createUser({
        fullName,
        email,
        password,
        phone: phone || undefined,
        tenantRole,
        projectAssignments: projectId ? [{ projectId, role: projectRole }] : [],
      });
      setQuery('');
      setFullName('');
      setEmail('');
      setPhone('');
      setPassword('');
      setShowForm(false);
      await onRefresh();
      setMessage('Usuario agregado correctamente a tu constructora.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudo crear el usuario.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRoleChange(
    target: TenantUserItem,
    changes: Parameters<typeof api.updateUserRoles>[1],
  ) {
    setBusy(true);
    setMessage(null);
    try {
      await api.updateUserRoles(target.id, { expectedRolesVersion: target.rolesVersion, ...changes });
      setEditing(null);
      await onRefresh();
      setMessage('Permisos actualizados.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudo actualizar el rol.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-[17px] font-semibold text-[#17191C]">
            {currentUser.tenant.name}
          </h2>
          <p className="text-[13px] text-[#4B525E]">
            {canCreate
              ? 'Solo ves y administras a las personas de tu constructora.'
              : 'Directorio de personas con acceso a tu constructora (solo lectura).'}
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            aria-expanded={showForm}
            onClick={() => { setEditing(null); setShowForm(v => !v); }}
            className="h-10 px-4 rounded-[6px] bg-[#1C3D8C] hover:bg-[#153070] text-white text-[14px] font-medium inline-flex shrink-0 items-center gap-2"
          >
            <UserPlus className="w-4 h-4" strokeWidth={1.75} />
            Agregar persona
          </button>
        )}
      </div>

      {message && (
        <div className="px-4 py-3 rounded-[6px] bg-[#EBF0FA] border border-[#C5D4F2] text-[#1C3D8C] text-[14px]">
          {message}
        </div>
      )}

      {showForm && (
        <form
          ref={form}
          onSubmit={handleCreateUser}
          className="bg-white border border-[#E2E0D8] rounded-[8px] p-5 grid grid-cols-1 md:grid-cols-3 gap-4"
        >
          <div>
            <label htmlFor="person-fullName" className="block text-[13px] font-medium mb-1">Nombre completo</label>
            <input
              required
              id="person-fullName" value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Ej. Pedro Soto"
              className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA]"
            />
          </div>
          <div>
            <label htmlFor="person-email" className="block text-[13px] font-medium mb-1">Correo electrónico</label>
            <input
              type="email"
              required
              id="person-email" value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="psoto@andes.cl"
              className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA]"
            />
          </div>
          <div>
            <label htmlFor="person-phone" className="block text-[13px] font-medium mb-1">Teléfono WhatsApp</label>
            <input
              id="person-phone" value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+56912345678"
              className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] font-numeric"
            />
          </div>
          <div>
            <label htmlFor="person-password" className="block text-[13px] font-medium mb-1">Contraseña inicial</label>
            <div className="relative">
              <input
                autoComplete="new-password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={8}
                id="person-password" value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full h-10 pl-3 pr-10 rounded-[6px] border border-[#C8C5BA]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-0 min-h-11 min-w-11 grid place-items-center top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#17191C]"
                title={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          <div>
            <label htmlFor="person-tenantRole" className="block text-[13px] font-medium mb-1">Nivel en constructora</label>
            <select
              id="person-tenantRole" value={tenantRole}
              onChange={(e) =>
                setTenantRole(e.target.value as 'TENANT_ADMIN' | 'OPERATIONS_MANAGER' | 'MEMBER')
              }
              className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] bg-white"
            >
              <option value="MEMBER">Integrante de Obra</option>
              <option value="OPERATIONS_MANAGER">Gerente de Operaciones</option>
              {canEditRoles && <option value="TENANT_ADMIN">Administrador de Constructora</option>}
            </select>
          </div>
          <div>
            <label htmlFor="person-projectId" className="block text-[13px] font-medium mb-1">Obra y cargo</label>
            <div className="grid gap-2">
              <select
                id="person-projectId" value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full min-w-0 h-10 px-2 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px]"
              >
                <option value="">Sin obra fija</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Cargo en la obra" value={projectRole}
                onChange={(e) => setProjectRole(e.target.value)}
                className="w-full min-w-0 h-10 px-2 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px]"
              >
                {PROJECT_ROLE_OPTIONS.filter(([val]) => canEditRoles || val !== 'SITE_ADMIN').map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="md:col-span-3 flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="h-10 px-4 rounded-[6px] border border-[#C8C5BA] text-[14px]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-10 px-4 rounded-[6px] bg-[#1C3D8C] text-white text-[14px] font-medium"
            >
              Guardar persona
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <FilterField label="Buscar persona, obra o cargo" value={query} onChange={setQuery} />
        <span className="text-sm text-slate-600" role="status">
          {query ? visible.length + ' de ' : ''}{users.length} {users.length === 1 ? 'persona' : 'personas'}
        </span>
      </div>
      {!visible.length && query && <p>No hay coincidencias. <button type="button" className="underline min-h-11" onClick={() => setQuery('')}>Ver todo el equipo</button></p>}
      <div className="bg-white border border-[#E2E0D8] rounded-[8px] overflow-x-auto">
        <table className="dx-team block md:table w-full text-left border-collapse">
          <thead className="hidden md:table-header-group">
            <tr className="border-b border-[#E2E0D8] bg-[#F6F5F1] text-[13px] text-[#4B525E]">
              <th className="py-3 px-4 font-medium">Persona</th>
              <th className="py-3 px-4 font-medium">Teléfono</th>
              <th className="py-3 px-4 font-medium">Nivel constructora</th>
              <th className="py-3 px-4 font-medium">Cargos por obra</th>
              <th className="py-3 px-4 font-medium">Notificaciones</th>
            </tr>
          </thead>
          <tbody className="block md:table-row-group divide-y divide-[#E2E0D8] text-[14px]">
            {visible.map((u) => {
              const notifCount = u.notificationRules?.length || 0;
              const isNotifOpen = notifOpenUserId === u.id;
              return (
              <Fragment key={u.id}>
              <tr className="grid gap-2 py-4 md:table-row">
                <td className="md:py-3.5 px-4 min-w-0">
                  <div className="dx-person">
                    <span className="dx-avatar" aria-hidden="true">{u.fullName.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()}</span>
                    <strong>{u.fullName}</strong>
                  </div>
                  <div className="text-[12px] text-[#6B7280] font-numeric whitespace-nowrap">{u.email}</div>
                </td>
                <td className="md:py-3.5 px-4 whitespace-nowrap font-numeric text-[13px] text-[#4B525E]">
                  {canEditRoles && editingPhoneId === u.id ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="tel"
                        aria-label={'Teléfono de ' + u.fullName} value={phoneDraft}
                        onChange={(e) => setPhoneDraft(e.target.value)}
                        placeholder="+56912345678"
                        className="h-8 w-36 px-2 rounded-[5px] border border-[#C8C5BA] bg-white text-[13px]"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSavePhone(u.id)}
                        className="h-8 px-2.5 rounded-[5px] bg-[#132347] text-white text-[12px]"
                      >
                        Guardar
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingPhoneId(null)}
                        className="h-8 px-2 text-[12px] text-[#6B7280]"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 whitespace-nowrap">
                      <span className="whitespace-nowrap">{u.phone || '—'}</span>
                      {canEditRoles && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPhoneId(u.id);
                            setPhoneDraft(u.phone || '+569');
                          }}
                          className="text-[11px] text-[#1C3D8C] hover:underline whitespace-nowrap shrink-0"
                        >
                          Editar
                        </button>
                      )}
                    </div>
                  )}
                </td>
                <td className="md:py-3.5 px-4 min-w-0">
                  {canEditRoles && u.id !== currentUser.id ? (
                    <select
                      aria-label={'Nivel de ' + u.fullName} value={u.tenantRole}
                      disabled={busy || !!editing}
                      onChange={e => handleRoleChange(u, { tenantRole: e.target.value as TenantUserItem['tenantRole'] })}
                      className="max-w-full h-9 px-2.5 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px]"
                    >
                      <option value="TENANT_ADMIN">Administrador de Constructora</option>
                      <option value="OPERATIONS_MANAGER">Gerente de Operaciones</option>
                      <option value="MEMBER">Integrante de Obra</option>
                    </select>
                  ) : (
                    <span className="text-[13px] text-[#17191C]">
                      {TENANT_ROLE_TEXT[u.tenantRole] || u.tenantRole}
                    </span>
                  )}
                </td>
                <td className="md:py-3.5 px-4 min-w-0">
                  {u.projectRoles.length === 0 ? (
                    <span className="text-[13px] text-[#6B7280]">{u.tenantRole === 'MEMBER' ? 'Sin obra asignada' : 'Todas las obras (según nivel)'}</span>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {u.projectRoles.map((r, idx) => (
                        <span
                          key={`${r.projectId}-${idx}`}
                          className="px-2 py-0.5 rounded-[4px] bg-[#F6F5F1] border border-[#E2E0D8] text-[12px]"
                        >
                          {r.projectName}: <strong>{PROJECT_ROLE_TEXT[r.role] || r.role}</strong>
                        </span>
                      ))}
                    </div>
                  )}
                  {canEditRoles && <button type="button" aria-label={'Editar obras de ' + u.fullName}
                    disabled={busy} className="block mt-2 text-[13px] font-medium text-[#1C3D8C] hover:underline"
                    onClick={() => { setEditing(u); setShowForm(false); setMessage(null); }}>
                    Editar obras
                  </button>}
                  {editing?.id === u.id && <Assignments target={editing} projects={projects} busy={busy}
                    cancel={() => setEditing(null)}
                    save={projectAssignments => handleRoleChange(editing, { projectAssignments })} />}
                </td>
                <td className="md:py-3.5 px-4 whitespace-nowrap">
                  <button
                    type="button"
                    aria-expanded={isNotifOpen}
                    aria-label={'Reglas de aviso de ' + u.fullName}
                    onClick={() => setNotifOpenUserId(isNotifOpen ? null : u.id)}
                    style={
                      isNotifOpen
                        ? { backgroundColor: '#132347', color: '#FFFFFF', borderColor: '#132347' }
                        : undefined
                    }
                    className={`h-8 px-2.5 rounded-[6px] border text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                      isNotifOpen
                        ? 'bg-[#132347] text-white border-[#132347]'
                        : 'bg-[#FAF9F6] hover:bg-[#EBF0FA] text-[#132347] border-[#D4D2C9]'
                    }`}
                  >
                    <Bell className="w-3.5 h-3.5 shrink-0" />
                    <span>{notifCount} {notifCount === 1 ? 'regla' : 'reglas'}</span>
                  </button>
                </td>
              </tr>
              {isNotifOpen && (
                <tr className="bg-[#FAF9F6]">
                  <td colSpan={5} className="px-4 py-3.5 border-t border-[#ECEAE3]">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                      <div className="text-[12.5px] font-semibold text-[#132347]">
                        Reglas de aviso para {u.fullName} ({u.phone || 'sin teléfono'})
                      </div>
                      <span className="text-[11.5px] text-[#6B7280]">
                        {canCreate ? 'Cambios se guardan automáticamente' : 'Solo lectura'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      {NOTIFICATION_EVENTS.map((ev) => {
                        const waOn = hasRule(u, ev.type, 'WHATSAPP');
                        const callOn = hasRule(u, ev.type, 'CALL');
                        return (
                          <div
                            key={ev.type}
                            className="bg-white border border-[#E2E0D8] rounded-[6px] p-2.5 space-y-2"
                          >
                            <div className="text-[12px] font-medium text-[#17191C]">
                              {ev.label}
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={!canCreate || busy}
                                aria-pressed={waOn}
                                onClick={() => void handleToggleNotification(u, ev.type, 'WHATSAPP')}
                                className={`flex-1 h-7 px-2 rounded text-[11.5px] font-medium inline-flex items-center justify-center gap-1 border transition-colors ${
                                  waOn
                                    ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#166534]'
                                    : 'bg-white border-[#D4D2C9] text-[#6B7280] hover:bg-[#F3F4F6]'
                                }`}
                              >
                                <MessageSquare className="w-3 h-3" />
                                <span>WhatsApp</span>
                              </button>
                              <button
                                type="button"
                                disabled={!canCreate || busy}
                                aria-pressed={callOn}
                                onClick={() => void handleToggleNotification(u, ev.type, 'CALL')}
                                className={`flex-1 h-7 px-2 rounded text-[11.5px] font-medium inline-flex items-center justify-center gap-1 border transition-colors ${
                                  callOn
                                    ? 'bg-[#EBF0FA] border-[#93C5FD] text-[#132347]'
                                    : 'bg-white border-[#D4D2C9] text-[#6B7280] hover:bg-[#F3F4F6]'
                                }`}
                              >
                                <PhoneCall className="w-3 h-3" />
                                <span>Llamada</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </td>
                </tr>
              )}
              </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type Assignment = { projectId: string; role: string };

function Assignments({ target, projects, busy, save, cancel }: {
  target: TenantUserItem;
  projects: ProjectItem[];
  busy: boolean;
  save: (rows: Assignment[]) => void;
  cancel: () => void;
}) {
  const [rows, setRows] = useState<Assignment[]>(() =>
    target.projectRoles.map(({ projectId, role }) => ({ projectId, role })));
  const update = (index: number, change: Partial<Assignment>) =>
    setRows(rows.map((row, i) => i === index ? { ...row, ...change } : row));
  const selectStyle = 'w-full min-w-0 h-9 px-2 border border-[#C8C5BA] rounded-[6px] bg-white';
  return <form className="mt-2 space-y-3 text-[13px]" onSubmit={e => { e.preventDefault(); save(rows); }}>
    {rows.map((row, i) => (
      <fieldset key={i} className="space-y-1.5 min-w-0" disabled={busy}>
        <select aria-label={'Obra ' + (i + 1)} className={selectStyle} value={row.projectId} required
          onChange={e => update(i, { projectId: e.target.value })}>
          {!projects.some(p => p.id === row.projectId) && <option value={row.projectId}>Obra inactiva</option>}
          {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select aria-label={'Cargo ' + (i + 1)} className={selectStyle} value={row.role}
          onChange={e => update(i, { role: e.target.value })}>
          {PROJECT_ROLE_OPTIONS.map(([role, label]) => <option key={role} value={role}>{label}</option>)}
        </select>
        <button type="button" className="text-[#A12F19]" onClick={() => setRows(rows.filter((_, j) => i !== j))}>
          Quitar cargo {i + 1}
        </button>
      </fieldset>
    ))}
    {rows.length === 0 && <p>{target.tenantRole === 'MEMBER' ? 'Quedará sin acceso a obras.' : 'Conserva la consulta del portafolio.'}</p>}
    <button type="button" className="block font-medium text-[#1C3D8C]" disabled={!projects.length || busy}
      onClick={() => setRows([...rows, { projectId: projects[0].id, role: 'FIELD_CHIEF' }])}>
      + Agregar cargo
    </button>
    <div className="flex gap-3 flex-wrap">
      <button disabled={busy} className="px-3 h-9 bg-[#1C3D8C] text-white rounded-[6px]">Guardar cargos</button>
      <button type="button" onClick={cancel} disabled={busy}>Cancelar</button>
    </div>
  </form>;
}
