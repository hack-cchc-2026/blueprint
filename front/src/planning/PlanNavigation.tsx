import type { ReactNode } from 'react';
import { prefersReducedMotion } from '../industrial/motion';
import './navigation.css';

export function jumpTo(target: HTMLElement | null) {
  if (!target) return;
  // Avoid a long animated trip through an entire plan on a phone.
  const nearby = Math.abs(target.getBoundingClientRect().top) < window.innerHeight;
  target.focus({ preventScroll: true });
  target.scrollIntoView({
    block: 'start',
    behavior: nearby && !prefersReducedMotion() ? 'smooth' : 'instant',
  });
}

export function Jump({ id, children }: { id: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-controls={id}
      className="dx-plan-jump"
      onClick={() => jumpTo(document.getElementById(id))}
    >
      {children}
    </button>
  );
}
