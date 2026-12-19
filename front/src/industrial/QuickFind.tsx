import { matchesQuery } from './FilterField';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Building2, CornerDownLeft, Search, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';
import type { ProjectItem } from '../lib/api';
import { reveal } from './motion';
import type { NavItemConfig } from './Navigation';

type Destination = Pick<NavItemConfig, 'to' | 'label' | 'icon'> & { detail?: string };
const aliases: Partial<Record<NavItemConfig['id'], string>> = {
  projects: 'materiales inventario bodega órdenes de compra despachos',
  planning: 'plan gantt calendario partidas semana',
  decisions: 'bloqueos restricciones urgencias seguridad',
  erp: 'inventario compras',
  whatsapp: 'mensajes chats',
  calls: 'teléfono voz',
  users: 'personas usuarios roles',
  contacts: 'proveedores',
  assistant: 'asistente',
};

export function QuickFind({ items, projects }: { items: NavItemConfig[]; projects: ProjectItem[] }) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => {
    setOpen(false);
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== 'k' ||
        document.querySelector('dialog[open]')
      )
        return;
      event.preventDefault();
      setOpen(true);
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, [location.key]);

  return (
    <>
      <button
        type="button"
        className="dx-find"
        aria-label="Buscar obras y secciones"
        aria-keyshortcuts="Control+k Meta+k"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Search size={17} aria-hidden="true" />
        <span>Buscar</span>
        <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
      </button>
      {open && <Finder items={items} projects={projects} close={() => setOpen(false)} />}
    </>
  );
}

function Finder({
  items,
  projects,
  close,
}: {
  items: NavItemConfig[];
  projects: ProjectItem[];
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const navigate = useNavigate();
  const listId = useId();
  const sections = items.filter((item) => matchesQuery(query, [item.label, aliases[item.id]]));
  const sites = projects
    .filter((p) => matchesQuery(query, [p.code, p.name, p.location]))
    .map((p) => ({
      label: p.name,
      to: '/#obra-' + p.id,
      icon: Building2,
      detail: [p.code, p.location].filter(Boolean).join(' · '),
    }));
  const results: Destination[] = [...sections, ...sites];
  const current = Math.min(index, results.length - 1);

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    input.current?.focus();
    const cleanup = reveal(node, 'popup');
    return () => {
      cleanup();
      node.close();
    };
  }, []);
  useLayoutEffect(() => {
    const list = document.getElementById(listId);
    if (current <= 0) list?.scrollTo(0, 0);
    else document.getElementById(listId + '-' + current)?.scrollIntoView({ block: 'nearest' });
  }, [current, listId, query]);

  function select(item: Destination) {
    close();
    navigate(item.to);
  }

  return (
    <dialog
      className="dx-dialog dx-finder"
      ref={dialog}
      aria-label="Buscar obras y secciones"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="dx-find-input">
        <Search size={19} />
        <input
          ref={input}
          type="text"
          role="combobox"
          placeholder="Buscar obra o sección"
          aria-label="Buscar obra o sección"
          aria-controls={listId}
          aria-expanded="true"
          aria-autocomplete="list"
          autoComplete="off"
          aria-activedescendant={current < 0 ? undefined : listId + '-' + current}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !results.length) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              select(results[current]);
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setIndex((current + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
            }
          }}
        />
        <button type="button" className="dx-icon" aria-label="Cerrar buscador" onClick={close}>
          <X size={18} />
        </button>
      </div>
      <div id={listId} role="listbox" aria-label="Destinos" className="dx-results">
        {results.map(({ to, label, detail, icon: Icon }, i) => (
          <div
            key={to}
            role="option"
            id={listId + '-' + i}
            aria-selected={i === current}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => select(results[i])}
          >
            <Icon size={18} />
            <span>
              {label}
              {detail && <small>{detail}</small>}
            </span>
            {i === current ? <CornerDownLeft size={16} /> : <ArrowUpRight size={16} />}
          </div>
        ))}
      </div>
      {!results.length && (
        <p role="status">No hay coincidencias. Prueba con el código de obra o el nombre de la sección.</p>
      )}
    </dialog>
  );
}
