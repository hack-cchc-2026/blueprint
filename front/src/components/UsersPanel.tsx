import { useState } from 'react';
import { Eye, EyeOff, UserPlus } from 'lucide-react';
import {
  api,
  PROJECT_ROLE_TEXT,
  TENANT_ROLE_TEXT,
  type AuthUser,
  type ProjectItem,
  type TenantUserItem,
} from '../lib/api';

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

  const [showForm, setShowForm] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('Destraba2026!');
  const [showPassword, setShowPassword] = useState(false);
  const [tenantRole, setTenantRole] = useState<'TENANT_ADMIN' | 'OPERATIONS_MANAGER' | 'MEMBER'>('MEMBER');
  const [projectId, setProjectId] = useState(projects[0]?.id || '');
  const [projectRole, setProjectRole] = useState('FIELD_CHIEF');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [editingPhoneId, setEditingPhoneId] = useState<string | null>(null);
  const [phoneDraft, setPhoneDraft] = useState('');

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
      setFullName('');
      setEmail('');
      setPhone('');
      setPassword('Destraba2026!');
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
    userId: string,
    newRole: 'TENANT_ADMIN' | 'OPERATIONS_MANAGER' | 'MEMBER',
  ) {
    setBusy(true);
    setMessage(null);
    try {
      await api.updateUserRoles(userId, { tenantRole: newRole });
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
            Equipo y permisos · {currentUser.tenant.name}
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
            onClick={() => setShowForm((v) => !v)}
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
          onSubmit={handleCreateUser}
          className="bg-white border border-[#E2E0D8] rounded-[8px] p-5 grid grid-cols-1 md:grid-cols-3 gap-4"
        >
          <div>
            <label className="block text-[13px] font-medium mb-1">Nombre completo</label>
            <input
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Ej. Pedro Soto"
              className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA]"
            />
          </div>
          <div>
            <label className="block text-[13px] font-medium mb-1">Correo electrónico</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="psoto@andes.cl"
              className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA]"
            />
          </div>
          <div>
            <label className="block text-[13px] font-medium mb-1">Teléfono WhatsApp</label>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+56912345678"
              className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] font-numeric"
            />
          </div>
          <div>
            <label className="block text-[13px] font-medium mb-1">Contraseña inicial</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full h-10 pl-3 pr-10 rounded-[6px] border border-[#C8C5BA]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#17191C]"
                title={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          <div>
            <label className="block text-[13px] font-medium mb-1">Nivel en constructora</label>
            <select
              value={tenantRole}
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
            <label className="block text-[13px] font-medium mb-1">Obra y cargo</label>
            <div className="grid gap-2">
              <select
                value={projectId}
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
                value={projectRole}
                onChange={(e) => setProjectRole(e.target.value)}
                className="w-full min-w-0 h-10 px-2 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px]"
              >
                {PROJECT_ROLE_OPTIONS.map(([val, label]) => (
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

      <div className="bg-white border border-[#E2E0D8] rounded-[8px] overflow-x-auto">
        <table className="block md:table w-full text-left border-collapse">
          <thead className="hidden md:table-header-group">
            <tr className="border-b border-[#E2E0D8] bg-[#F6F5F1] text-[13px] text-[#4B525E]">
              <th className="py-3 px-4 font-medium">Persona</th>
              <th className="py-3 px-4 font-medium">Teléfono</th>
              <th className="py-3 px-4 font-medium">Nivel constructora</th>
              <th className="py-3 px-4 font-medium">Cargos por obra</th>
            </tr>
          </thead>
          <tbody className="block md:table-row-group divide-y divide-[#E2E0D8] text-[14px]">
            {users.map((u) => (
              <tr key={u.id} className="grid gap-2 py-4 md:table-row">
                <td className="md:py-3.5 px-4 min-w-0">
                  <div className="font-medium text-[#17191C]">{u.fullName}</div>
                  <div className="text-[12px] text-[#6B7280] font-numeric">{u.email}</div>
                </td>
                <td className="md:py-3.5 px-4 min-w-0 font-numeric text-[13px] text-[#4B525E]">
                  {canEditRoles && editingPhoneId === u.id ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="tel"
                        value={phoneDraft}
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
                    <div className="flex items-center gap-2">
                      <span>{u.phone || '—'}</span>
                      {canEditRoles && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPhoneId(u.id);
                            setPhoneDraft(u.phone || '+569');
                          }}
                          className="text-[11px] text-[#1C3D8C] hover:underline"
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
                      value={u.tenantRole}
                      disabled={busy}
                      onChange={(e) =>
                        handleRoleChange(
                          u.id,
                          e.target.value as 'TENANT_ADMIN' | 'OPERATIONS_MANAGER' | 'MEMBER',
                        )
                      }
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
                    <span className="text-[13px] text-[#6B7280]">Todas las obras (según nivel)</span>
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
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
