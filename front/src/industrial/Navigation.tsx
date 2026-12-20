import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Grid2X2, X, type Building2 } from 'lucide-react';
import { gsap } from 'gsap';
import { reveal, prefersReducedMotion } from './motion';
import mark from './mark.svg';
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
      <img src={mark} width="33" height="33" alt="" />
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
    // Chat, search and history can select a link outside a short sidebar.
    // Scroll only the sidebar so the main view keeps its own target.
    const rail = nav.current;
    if (!desktop || !rail) return;
    const target = rail.querySelector('[data-active=true]')?.getBoundingClientRect();
    if (!target) return;
    const bounds = rail.getBoundingClientRect();
    if (target.top < bounds.top) rail.scrollTop += target.top - bounds.top;
    else if (target.bottom > bounds.bottom) rail.scrollTop += target.bottom - bounds.bottom;
  }, [location.key, desktop, items.length]);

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
    const preload = () => void item.preload().catch(() => undefined);
    return (
      <NavLink
        key={id}
        to={item.to}
        end={item.to === '/'}
        aria-label={item.label}
        data-active={active === id}
        data-section-link={id}
        onMouseEnter={preload}
        onFocus={preload}
        onClick={() => menu.current?.close()}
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
