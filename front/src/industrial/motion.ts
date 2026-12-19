import { gsap } from 'gsap';

const reducedMotion = '(prefers-reduced-motion: reduce)';
export function prefersReducedMotion() {
  return window.matchMedia(reducedMotion).matches;
}

// Only animate the surface being opened. Restore its exact inline styles
// on completion, interruption, unmount or a change to motion preferences.
export function reveal(element: HTMLElement | null, kind: 'popup' | 'sheet' | 'panel' = 'panel') {
  const media = window.matchMedia(reducedMotion);
  if (!element || media.matches) return () => {};
  const sheet = kind === 'sheet';
  let done = false;
  function cleanup() {
    if (done) return;
    done = true;
    media.removeEventListener('change', cleanup);
    tween.revert();
  }
  const tween = gsap.from(element, {
    y: sheet ? 32 : kind === 'popup' ? -5 : 7,
    opacity: sheet ? 0.6 : 0.45,
    duration: sheet ? 0.27 : 0.18,
    ease: 'power3.out',
    onComplete: cleanup,
  });
  media.addEventListener('change', cleanup);
  return cleanup;
}
