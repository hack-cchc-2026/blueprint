import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronsUpDown, Plus, X } from 'lucide-react';
import { useLocation } from 'react-router';
import type { ProjectItem } from '../lib/api';
import { prefersReducedMotion, reveal } from './motion';

// Stay on this page when switching sites so open forms keep their drafts.
export function ProjectPicker({
  projects,
  slot,
  busy,
  onCreate,
}: {
  projects: ProjectItem[];
  slot: HTMLElement | null;
  busy: boolean;
  onCreate?: () => void;
}) {
  const [selected, select] = useState<string>();
  const sheet = useRef<HTMLDialogElement>(null);
  const mobile = useRef<HTMLDivElement>(null);
  const { hash, key } = useLocation();
  const linkedId = projects.find((p) => '#obra-' + p.id === hash)?.id;
  const current = projects.find((p) => p.id === selected) ?? projects[0];
  const compact = !slot && projects.length > 2;

  useEffect(() => {
    if (!linkedId) return;
    const frame = requestAnimationFrame(() => document.getElementById('obra-' + linkedId)?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  }, [linkedId, key]);

  useLayoutEffect(() => {
    const picker = mobile.current;
    const shell = picker?.closest<HTMLElement>('.industrial');
    if (!picker || !shell) return;
    const measure = () => shell.style.setProperty('--dx-picker-height', picker.offsetHeight + 'px');
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(picker);
    return () => {
      observer.disconnect();
      shell.style.removeProperty('--dx-picker-height');
    };
  }, [slot]);

  useEffect(() => {
    const nodes = projects.map((p) => document.getElementById('obra-' + p.id));
    function sync() {
      const atEnd =
        window.scrollY > 0 &&
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 1;
      const next = atEnd
        ? nodes.length - 1
        : nodes.findIndex((node) => node && node.getBoundingClientRect().bottom > window.innerHeight * 0.4);
      select(projects[next]?.id ?? projects.at(-1)?.id);
    }
    sync();
    window.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    return () => {
      window.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
    };
  }, [projects]);

  useEffect(() => {
    const area = slot?.querySelector('.dx-sites');
    const button = area?.querySelector<HTMLElement>('[aria-pressed=true]');
    if (!area || !button) return;
    const a = area.getBoundingClientRect();
    const b = button.getBoundingClientRect();
    if (b.top < a.top) area.scrollTop += b.top - a.top;
    if (b.bottom > a.bottom) area.scrollTop += b.bottom - a.bottom;
  }, [selected, slot]);

  const sites = (
    <div className="dx-sites">
      {projects.map((project) => (
        <button
          className="dx-site"
          type="button"
          key={project.id}
          aria-pressed={project.id === current?.id}
          onClick={() => {
            sheet.current?.close();
            document.getElementById('obra-' + project.id)?.scrollIntoView({
              behavior: prefersReducedMotion() ? 'instant' : 'smooth',
            });
            select(project.id);
          }}
        >
          <code>{project.code}</code>
          <strong>{project.name}</strong>
          {project.location && <small>{project.location}</small>}
          {compact && project.id === current?.id && <Check size={18} />}
        </button>
      ))}
    </div>
  );

  const picker = (
    <div className="dx-picker">
      <div className="dx-row">
        <h2>
          Obras <sup>{String(projects.length).padStart(2, '0')}</sup>
        </h2>
        {onCreate && (
          <button className="dx-new" type="button" aria-label="Nueva obra" disabled={busy} onClick={onCreate}>
            <Plus size={16} />
            <span>Nueva obra</span>
          </button>
        )}
      </div>
      {compact ? (
        <>
          <button
            type="button"
            className="dx-change-site"
            aria-haspopup="dialog"
            onClick={() => {
              sheet.current?.showModal();
              sheet.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
              reveal(sheet.current, 'sheet');
            }}
          >
            <span>
              <small>Cambiar obra · {current.code}</small>
              <strong>{current.name}</strong>
            </span>
            <ChevronsUpDown size={18} />
          </button>
          <dialog
            ref={sheet}
            className="dx-dialog dx-site-sheet"
            aria-label="Cambiar obra"
            onClick={(e) => {
              if (e.target === e.currentTarget) sheet.current?.close();
            }}
          >
            <div className="dx-dialog-body">
              <div className="dx-row">
                <h2>Obras ({projects.length})</h2>
                <button
                  type="button"
                  className="dx-icon"
                  aria-label="Cerrar"
                  onClick={() => sheet.current?.close()}
                >
                  <X />
                </button>
              </div>
              {sites}
            </div>
          </dialog>
        </>
      ) : (
        sites
      )}
    </div>
  );
  return slot ? (
    createPortal(picker, slot)
  ) : (
    <div ref={mobile} className="dx-mobile-picker">
      {picker}
    </div>
  );
}
