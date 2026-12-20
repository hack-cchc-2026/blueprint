'use client';

import { useMemo, useState } from 'react';
import {
  Building2,
  Check,
  Mail,
  Pencil,
  Phone,
  Plus,
  Search,
  Tag,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { Contact, ContactRoleCategory } from '@/lib/types';

export interface ContactPayload {
  id?: string;
  name: string;
  role: string;
  phone: string;
  category: ContactRoleCategory;
  team?: string;
  company?: string;
  email?: string;
  notes?: string;
}

interface PeoplePanelProps {
  contacts: Contact[];
  onAddContact: (payload: Omit<ContactPayload, 'id'>) => Promise<void>;
  onUpdateContact: (payload: Required<Pick<ContactPayload, 'id'>> & ContactPayload) => Promise<void>;
  onDeleteContact: (id: string) => Promise<void>;
  onBackToBoard: () => void;
  busyAction: boolean;
}

const ROLE_META: Record<
  ContactRoleCategory,
  { label: string; defaultTeam: string; avatarBg: string; pillCls: string }
> = {
  jefe_proyecto: {
    label: 'Jefe de proyecto',
    defaultTeam: 'Jefatura',
    avatarBg: '#132347',
    pillCls: 'bg-[#EBF0FA] text-[#1C3D8C] border-[#C5D4F2]',
  },
  proveedor: {
    label: 'Proveedor / Subcontrato',
    defaultTeam: 'Proveedores',
    avatarBg: '#B84A0E',
    pillCls: 'bg-[#FDF3EC] text-[#B84A0E] border-[#F5CBB0]',
  },
  bodeguero: {
    label: 'Bodeguero',
    defaultTeam: 'Bodega',
    avatarBg: '#157347',
    pillCls: 'bg-[#EDF7F1] text-[#157347] border-[#B7E1C8]',
  },
  obrero: {
    label: 'Terreno / Cuadrilla',
    defaultTeam: 'Cuadrilla Terreno',
    avatarBg: '#4B525E',
    pillCls: 'bg-[#F4F3EE] text-[#4B525E] border-[#E2E0D8]',
  },
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

export function PeoplePanel({
  contacts,
  onAddContact,
  onUpdateContact,
  onDeleteContact,
  onBackToBoard,
  busyAction,
}: PeoplePanelProps) {
  const [selectedTeam, setSelectedTeam] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [customTeams, setCustomTeams] = useState<string[]>([]);
  const [addingTeam, setAddingTeam] = useState(false);
  const [newTeamName, setNewTeamName] = useState('');

  // Modal / Drawer state for Create or Edit
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formName, setFormName] = useState('');
  const [formPhone, setFormPhone] = useState('+569 ');
  const [formRole, setFormRole] = useState('');
  const [formCompany, setFormCompany] = useState('');
  const [formTeam, setFormTeam] = useState('Cuadrilla Terreno');
  const [formCategory, setFormCategory] = useState<ContactRoleCategory>('obrero');
  const [formEmail, setFormEmail] = useState('');
  const [formNotes, setFormNotes] = useState('');

  const teams = useMemo(() => {
    const map = new Map<string, number>();
    ['Jefatura', 'Proveedores', 'Bodega', 'Cuadrilla Terreno', ...customTeams].forEach((t) => {
      if (!map.has(t)) map.set(t, 0);
    });
    for (const c of contacts) {
      const t = c.team || ROLE_META[c.category]?.defaultTeam || 'General';
      map.set(t, (map.get(t) || 0) + 1);
    }
    return Array.from(map.entries());
  }, [contacts, customTeams]);

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contacts.filter((c) => {
      const team = c.team || ROLE_META[c.category]?.defaultTeam || 'General';
      if (selectedTeam !== 'ALL' && team !== selectedTeam) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.role.toLowerCase().includes(q) ||
        (c.company || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        team.toLowerCase().includes(q)
      );
    });
  }, [contacts, selectedTeam, search]);

  function openCreateModal() {
    setEditingId(null);
    setFormName('');
    setFormPhone('+569 ');
    setFormRole('');
    setFormCompany('');
    setFormCategory('obrero');
    setFormTeam(selectedTeam !== 'ALL' ? selectedTeam : 'Cuadrilla Terreno');
    setFormEmail('');
    setFormNotes('');
    setModalOpen(true);
  }

  function openEditModal(c: Contact) {
    setEditingId(c.id);
    setFormName(c.name);
    setFormPhone(c.phone);
    setFormRole(c.role);
    setFormCompany(c.company || '');
    setFormCategory(c.category);
    setFormTeam(c.team || ROLE_META[c.category]?.defaultTeam || 'General');
    setFormEmail(c.email || '');
    setFormNotes(c.notes || '');
    setModalOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!formName.trim() || !formPhone.trim()) return;
    const payload = {
      name: formName.trim(),
      phone: formPhone.trim(),
      role: formRole.trim() || ROLE_META[formCategory].label,
      category: formCategory,
      team: formTeam.trim() || ROLE_META[formCategory].defaultTeam,
      company: formCompany.trim() || undefined,
      email: formEmail.trim() || undefined,
      notes: formNotes.trim() || undefined,
    };

    if (editingId) {
      await onUpdateContact({ id: editingId, ...payload });
    } else {
      await onAddContact(payload);
    }
    setModalOpen(false);
  }

  function handleAddTeam(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = newTeamName.trim();
    if (!cleaned) return;
    if (!customTeams.includes(cleaned)) {
      setCustomTeams((prev) => [...prev, cleaned]);
    }
    setSelectedTeam(cleaned);
    setNewTeamName('');
    setAddingTeam(false);
  }

  return (
    <div className="h-[calc(100vh-56px)] flex bg-[#FAF9F6] overflow-hidden">
      {/* Left Sidebar — Google Contacts style */}
      <aside className="w-[248px] shrink-0 border-r border-[#E2E0D8] bg-white p-4 flex flex-col gap-5 overflow-y-auto">
        <button
          type="button"
          onClick={openCreateModal}
          className="h-11 px-4 rounded-full bg-[#132347] hover:bg-[#1C3263] text-white text-[13.5px] font-medium inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-colors"
        >
          <UserPlus className="w-4 h-4" />
          Crear contacto
        </button>

        <nav className="space-y-1">
          <button
            type="button"
            onClick={() => setSelectedTeam('ALL')}
            className={`w-full h-9 px-3 rounded-full text-[13px] font-medium flex items-center justify-between cursor-pointer transition-colors ${
              selectedTeam === 'ALL'
                ? 'bg-[#EBF0FA] text-[#132347]'
                : 'text-[#4B525E] hover:bg-[#F4F3EE]'
            }`}
          >
            <span className="inline-flex items-center gap-2.5">
              <Users className="w-4 h-4" />
              Contactos
            </span>
            <span className="text-[12px] font-mono">{contacts.length}</span>
          </button>
        </nav>

        <div className="border-t border-[#ECEAE3] pt-4">
          <div className="flex items-center justify-between px-2 mb-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7A818E]">
              Equipos / Etiquetas
            </span>
            <button
              type="button"
              onClick={() => setAddingTeam((v) => !v)}
              title="Crear equipo"
              className="w-6 h-6 rounded-full hover:bg-[#F4F3EE] text-[#4B525E] inline-flex items-center justify-center cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {addingTeam && (
            <form onSubmit={handleAddTeam} className="mb-2 flex items-center gap-1 px-1">
              <input
                type="text"
                autoFocus
                placeholder="Ej: Subcontratos"
                value={newTeamName}
                onChange={(e) => setNewTeamName(e.target.value)}
                className="flex-1 min-w-0 h-8 px-2.5 rounded-[7px] border border-[#1C3D8C] text-[12.5px] bg-white"
              />
              <button
                type="submit"
                className="h-8 px-2 rounded-[7px] bg-[#132347] text-white text-[12px] cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
            </form>
          )}

          <div className="space-y-0.5">
            {teams.map(([teamName, count]) => {
              const active = selectedTeam === teamName;
              return (
                <button
                  key={teamName}
                  type="button"
                  onClick={() => setSelectedTeam(teamName)}
                  className={`w-full h-9 px-3 rounded-full text-[13px] flex items-center justify-between cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#EBF0FA] text-[#132347] font-medium'
                      : 'text-[#4B525E] hover:bg-[#F4F3EE]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5 truncate">
                    <Tag className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{teamName}</span>
                  </span>
                  <span className="text-[11.5px] font-mono text-[#7A818E]">{count}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-auto pt-4 border-t border-[#ECEAE3]">
          <p className="text-[11.5px] text-[#7A818E] leading-relaxed px-2">
            Directorio exclusivo de contactos y equipos para ejecutar automatizaciones por WhatsApp
            y llamadas.
          </p>
        </div>
      </aside>

      {/* Main Content — Search + Google Contacts-like Table */}
      <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E0D8] bg-white flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[260px] max-w-xl">
            <Search className="w-4 h-4 text-[#7A818E] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar contactos por nombre, teléfono, cargo, empresa o equipo..."
              className="w-full h-10 pl-10 pr-4 rounded-full bg-[#F4F3EE] border border-transparent focus:border-[#132347] focus:bg-white text-[13.5px] text-[#17191C] outline-none transition-colors"
            />
          </div>

          <button
            type="button"
            onClick={onBackToBoard}
            className="h-9 px-3.5 rounded-[8px] bg-white border border-[#C8C5BA] hover:border-[#132347] text-[13px] font-medium text-[#17191C] cursor-pointer"
          >
            ← Volver a Planificación
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          <div className="flex items-baseline justify-between mb-3">
            <h1 className="text-[18px] font-semibold text-[#17191C]">
              {selectedTeam === 'ALL' ? 'Todos los contactos' : `Equipo: ${selectedTeam}`}{' '}
              <span className="text-[13.5px] font-normal text-[#7A818E]">
                ({filteredContacts.length})
              </span>
            </h1>
          </div>

          <div className="bg-white rounded-[12px] border border-[#E2E0D8] overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#ECEAE3] text-[11.5px] font-semibold uppercase tracking-wider text-[#7A818E] bg-[#FAF9F6]">
                  <th className="py-3 pl-5 pr-3">Nombre</th>
                  <th className="py-3 px-3">Teléfono</th>
                  <th className="py-3 px-3">Cargo y empresa</th>
                  <th className="py-3 px-3">Equipo / Rol IA</th>
                  <th className="py-3 pl-3 pr-5 text-right w-[104px]">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EFEA]">
                {filteredContacts.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-[13.5px] text-[#7A818E]">
                      No hay contactos en esta vista. Haz clic en{' '}
                      <button
                        type="button"
                        onClick={openCreateModal}
                        className="text-[#1C3D8C] font-medium hover:underline cursor-pointer"
                      >
                        Crear contacto
                      </button>{' '}
                      para agregar uno.
                    </td>
                  </tr>
                ) : (
                  filteredContacts.map((c) => {
                    const meta = ROLE_META[c.category] || ROLE_META.obrero;
                    const teamLabel = c.team || meta.defaultTeam;
                    return (
                      <tr
                        key={c.id}
                        onClick={() => openEditModal(c)}
                        className="group hover:bg-[#FAF9F6] transition-colors cursor-pointer"
                      >
                        <td className="py-3 pl-5 pr-3">
                          <div className="flex items-center gap-3">
                            <div
                              className="w-9 h-9 rounded-full text-white text-[12.5px] font-semibold flex items-center justify-center shrink-0"
                              style={{ backgroundColor: meta.avatarBg }}
                            >
                              {initials(c.name)}
                            </div>
                            <div className="min-w-0">
                              <div className="text-[14px] font-medium text-[#17191C] truncate">
                                {c.name}
                              </div>
                              {c.email && (
                                <div className="text-[11.5px] text-[#7A818E] inline-flex items-center gap-1 truncate">
                                  <Mail className="w-3 h-3" />
                                  {c.email}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 text-[13px] font-mono text-[#17191C] whitespace-nowrap">
                            <Phone className="w-3.5 h-3.5 text-[#7A818E] shrink-0" />
                            {c.phone}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <div className="text-[13px] text-[#17191C]">{c.role}</div>
                          {c.company && (
                            <div className="text-[11.5px] text-[#7A818E] inline-flex items-center gap-1">
                              <Building2 className="w-3 h-3" />
                              {c.company}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`text-[11.5px] font-medium px-2.5 py-0.5 rounded-full border ${meta.pillCls}`}
                            >
                              {teamLabel}
                            </span>
                            <span className="text-[11px] text-[#7A818E]">{meta.label}</span>
                          </div>
                        </td>
                        <td
                          className="py-3 pl-3 pr-5 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1 opacity-80 group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={() => openEditModal(c)}
                              title="Editar contacto"
                              className="w-8 h-8 rounded-full hover:bg-[#EBF0FA] text-[#4B525E] hover:text-[#132347] inline-flex items-center justify-center cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busyAction || contacts.length <= 1}
                              onClick={() => onDeleteContact(c.id)}
                              title="Eliminar contacto"
                              className="w-8 h-8 rounded-full hover:bg-[#FDF0EF] text-[#4B525E] hover:text-[#C4342D] inline-flex items-center justify-center cursor-pointer disabled:opacity-40"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </main>

      {/* Create / Edit Contact Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-[14px] bg-white border border-[#E2E0D8] shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#ECEAE3] flex items-center justify-between">
              <h2 className="text-[16px] font-semibold text-[#17191C]">
                {editingId ? 'Editar contacto' : 'Crear nuevo contacto'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="w-8 h-8 rounded-full hover:bg-[#F4F3EE] text-[#4B525E] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[12px] font-medium text-[#4B525E] mb-1">
                    Nombre *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ej: Andrea Morales"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="w-full h-9 px-3 rounded-[8px] border border-[#D8D5CC] focus:border-[#132347] text-[13.5px] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#4B525E] mb-1">
                    Teléfono (WhatsApp / Llamada) *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="+569 12345678"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    className="w-full h-9 px-3 rounded-[8px] border border-[#D8D5CC] focus:border-[#132347] text-[13.5px] font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#4B525E] mb-1">
                    Cargo
                  </label>
                  <input
                    type="text"
                    placeholder="Ej: Jefe de Terreno / Subcontratista"
                    value={formRole}
                    onChange={(e) => setFormRole(e.target.value)}
                    className="w-full h-9 px-3 rounded-[8px] border border-[#D8D5CC] focus:border-[#132347] text-[13.5px] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#4B525E] mb-1">
                    Empresa (opcional)
                  </label>
                  <input
                    type="text"
                    placeholder="Ej: Constructora Cordillera"
                    value={formCompany}
                    onChange={(e) => setFormCompany(e.target.value)}
                    className="w-full h-9 px-3 rounded-[8px] border border-[#D8D5CC] focus:border-[#132347] text-[13.5px] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#4B525E] mb-1">
                    Equipo / Etiqueta
                  </label>
                  <input
                    type="text"
                    list="team-suggestions"
                    placeholder="Ej: Proveedores, Bodega, Jefatura..."
                    value={formTeam}
                    onChange={(e) => setFormTeam(e.target.value)}
                    className="w-full h-9 px-3 rounded-[8px] border border-[#D8D5CC] focus:border-[#132347] text-[13.5px] outline-none"
                  />
                  <datalist id="team-suggestions">
                    {teams.map(([t]) => (
                      <option key={t} value={t} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#4B525E] mb-1">
                    Rol para automatizaciones IA
                  </label>
                  <select
                    value={formCategory}
                    onChange={(e) => {
                      const next = e.target.value as ContactRoleCategory;
                      setFormCategory(next);
                      if (!editingId) setFormTeam(ROLE_META[next].defaultTeam);
                    }}
                    className="w-full h-9 px-2.5 rounded-[8px] border border-[#D8D5CC] bg-white text-[13px] outline-none"
                  >
                    <option value="jefe_proyecto">Jefe de proyecto</option>
                    <option value="proveedor">Proveedor / Subcontrato</option>
                    <option value="bodeguero">Bodeguero</option>
                    <option value="obrero">Terreno / Cuadrilla</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#4B525E] mb-1">
                    Correo (opcional)
                  </label>
                  <input
                    type="email"
                    placeholder="nombre@empresa.cl"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    className="w-full h-9 px-3 rounded-[8px] border border-[#D8D5CC] focus:border-[#132347] text-[13.5px] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#4B525E] mb-1">
                    Notas (opcional)
                  </label>
                  <input
                    type="text"
                    placeholder="Horario preferido, especialidad..."
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    className="w-full h-9 px-3 rounded-[8px] border border-[#D8D5CC] focus:border-[#132347] text-[13.5px] outline-none"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[#ECEAE3]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-9 px-4 rounded-[8px] bg-white border border-[#D8D5CC] text-[13px] font-medium text-[#4B525E] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busyAction || !formName.trim() || !formPhone.trim()}
                  className="h-9 px-4 rounded-[8px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  {editingId ? 'Guardar cambios' : 'Guardar contacto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
