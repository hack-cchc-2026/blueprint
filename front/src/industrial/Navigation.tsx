import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Grid2X2, X, type Building2 } from 'lucide-react';
import { gsap } from 'gsap';
import { reveal, prefersReducedMotion } from './motion';
import { NavLink, useLocation } from 'react-router';
import type { NavTab } from '../App';

export interface NavItemConfig {
  id: NavTab;
  to: string;
  label: string;
  icon: typeof Building2;
  preload: () => Promise<unknown>;
}

const groups: [string, NavTab[]][] = [
  ['Operación', ['projects', 'planning', 'decisions', 'erp']],
  ['Comunicación', ['whatsapp', 'calls', 'contacts', 'assistant']],
  ['Gestión', ['automations', 'users', 'vector']],
];
const shortcuts: Partial<Record<NavTab, string>> = {
  projects: 'Obras',
  planning: 'Plan',
  decisions: 'Trabas',
  whatsapp: 'Chats',
};

export function Brand() {
  return (
    <NavLink className="dx-brand" to="/">
      <svg viewBox="0 0 32 32" width="33" height="33" fill="currentColor" aria-hidden="true">
        <path d="M2 12.5 13 7v7.5l-4.3 2.2v6L2 19.3zM15 6l9-4.5 6 3V21l-15 7.7v-7.6l8.3-4.2v-6.5L15 14.6z" />
        <path d="m11 18 10-5v2.7l-7.9 4V28L11 26.8z" />
      </svg>
      dextraba
    </NavLink>
  );
}

export function Navigation({
  active,
  items,
  children,
}: {
  active: NavTab;
  items: NavItemConfig[];
  children: ReactNode;
}) {
  const menu = useRef<HTMLDialogElement>(null);
  const location = useLocation();
  const nav = useRef<HTMLElement>(null);
  const previous = useRef(active);
  const [desktop, setDesktop] = useState(() => window.matchMedia('(min-width: 951px)').matches);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 951px)');
    const update = () => setDesktop(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  useLayoutEffect(() => {
    menu.current?.close();
  }, [location.key]);

  // Move just the orange index mark. The actual links stay still and tappable.
  useLayoutEffect(() => {
    const findMark = (id: NavTab) =>
      nav.current?.querySelector<HTMLElement>(
        '[data-section-link="' + (desktop || shortcuts[id] ? id : 'more') + '"] > i',
      );
    const from = findMark(previous.current);
    const to = findMark(active);
    previous.current = active;
    if (!from || !to || to === from || prefersReducedMotion()) return;
    const a = from.getBoundingClientRect();
    const b = to.getBoundingClientRect();
    const move = gsap.from(to, {
      x: a.x - b.x,
      y: a.y - b.y,
      duration: 0.26,
      ease: 'power3.out',
      clearProps: 'transform',
    });
    return () => {
      move.revert();
    };
  }, [active, desktop]);

  function link(id: NavTab, compact = false) {
    const item = items.find((candidate) => candidate.id === id);
    if (!item) return null;
    const Icon = item.icon;
    return (
      <NavLink
        key={id}
        to={item.to}
        end={item.to === '/'}
        aria-label={item.label}
        data-active={active === id}
        data-section-link={id}
        onMouseEnter={() => void item.preload()}
        onFocus={() => void item.preload()}
        onClick={() => {
          menu.current?.close();
          if (item.to === location.pathname)
            window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
        }}
      >
        <i aria-hidden="true" />
        <Icon size={18} strokeWidth={1.8} />
        <span>{compact ? (shortcuts[id] ?? item.label) : item.label}</span>
      </NavLink>
    );
  }

  const links = (
    <div className="dx-links">
      {groups.map(([title, ids]) => (
        <div key={title}>
          {title && <p>{title}</p>}
          {ids.map((id) => link(id))}
        </div>
      ))}
    </div>
  );

  if (desktop)
    return (
      <nav ref={nav} className="dx-rail" aria-label="Secciones">
        {children}
        {links}
      </nav>
    );
  return (
    <>
      <nav ref={nav} className="dx-dock" aria-label="Navegación móvil">
        <div>{(Object.keys(shortcuts) as NavTab[]).map((id) => link(id, true))}</div>
        <button
          type="button"
          data-active={!shortcuts[active]}
          data-section-link="more"
          aria-haspopup="dialog"
          onClick={() => {
            menu.current?.showModal();
            reveal(menu.current, 'sheet');
          }}
        >
          <i aria-hidden="true" />
          <Grid2X2 size={20} /> Más
        </button>
      </nav>
      <dialog
        ref={menu}
        className="dx-dialog dx-sections"
        aria-label="Todas las secciones"
        onClick={(event) => {
          if (event.target === event.currentTarget) menu.current?.close();
        }}
      >
        <div className="dx-dialog-body">
          <div className="dx-row">
            <h2>Todas las secciones</h2>
            <button
              type="button"
              className="dx-icon"
              aria-label="Cerrar"
              onClick={() => menu.current?.close()}
            >
              <X />
            </button>
          </div>
          {links}
        </div>
      </dialog>
    </>
  );
}
