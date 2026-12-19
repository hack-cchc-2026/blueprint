import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';

type Point = { x: number; y: number };
type Drag = {
  pointerId: number;
  start: Point;
  grab: Point;
  last: Point;
  time: number;
  velocity: Point;
};

const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max));

export function useOwlDrag(open: () => void) {
  const launcher = useRef<HTMLButtonElement>(null);
  const drag = useRef<Drag | null>(null);
  const moved = useRef(false);
  const [flight, setFlight] = useState('');
  const [corner, setCorner] = useState({ top: false, left: false });
  const release = useRef<{ position: Point; velocity: Point } | null>(null);

  // CSS owns the resting position so the owl stays docked across resizes.
  // Animate the offset from the release point back to that corner.
  useLayoutEffect(() => {
    const button = launcher.current;
    const drop = release.current;
    release.current = null;
    if (!button || !drop) return;
    button.style.transform = '';
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const target = button.getBoundingClientRect();
    const bounds = button.parentElement!.getBoundingClientRect();
    const dx = drop.position.x - target.x;
    const dy = drop.position.y - target.y;
    const duration = Math.min(520, 260 + Math.hypot(dx, dy) * 0.32);
    // Cubic Hermite interpolation preserves release velocity and lands at rest.
    const { offsetLeft, offsetTop } = button;
    const frames = Array.from({ length: 25 }, (_, index) => {
      const t = index / 24;
      const remaining = (1 + 2 * t) * (1 - t) ** 2;
      const coast = duration * t * (1 - t) ** 2;
      const x = offsetLeft + dx * remaining + drop.velocity.x * coast;
      const y = offsetTop + dy * remaining + drop.velocity.y * coast;
      const tx = clamp(x, bounds.width - target.width) - offsetLeft;
      const ty = clamp(y, bounds.height - target.height) - offsetTop;
      return { transform: `translate(${tx}px, ${ty}px)` };
    });
    const motion = button.animate(frames, { duration });
    return () => motion.cancel();
  }, [corner]);

  function onPointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    // Suppress native link drags when the owl moves off a navigation item.
    event.preventDefault();
    const button = event.currentTarget;
    const box = button.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY };
    moved.current = false;
    drag.current = {
      pointerId: event.pointerId,
      start,
      grab: { x: start.x - box.x, y: start.y - box.y },
      last: start,
      time: event.timeStamp,
      velocity: { x: 0, y: 0 },
    };
    button.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    const { clientX: x, clientY: y, currentTarget: button } = event;
    if (!moved.current) {
      if (Math.hypot(x - d.start.x, y - d.start.y) < 6) return;
      moved.current = true;
      button.getAnimations().forEach((animation) => animation.cancel());
    }
    const bounds = button.parentElement!.getBoundingClientRect();
    const left = clamp(x - bounds.x - d.grab.x, bounds.width - button.offsetWidth);
    const top = clamp(y - bounds.y - d.grab.y, bounds.height - button.offsetHeight);
    button.style.transform = `translate(${left - button.offsetLeft}px, ${top - button.offsetTop}px)`;

    // Smooth high-frequency mouse and touch events over the last few frames.
    const elapsed = Math.max(1, event.timeStamp - d.time);
    const weight = 1 - Math.exp(-elapsed / 45);
    d.velocity.x += ((x - d.last.x) / elapsed - d.velocity.x) * weight;
    d.velocity.y += ((y - d.last.y) / elapsed - d.velocity.y) * weight;
    if (x !== d.last.x) setFlight(x < d.last.x ? 'fly-left' : 'fly-right');
    d.last = { x, y };
    d.time = event.timeStamp;
  }

  function finish(event: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    drag.current = null;
    if (!moved.current) return;
    setFlight('');
    const button = event.currentTarget;
    const bounds = button.parentElement!.getBoundingClientRect();
    const position = button.getBoundingClientRect();
    // A pause before release cancels the flick. Lost capture also settles locally.
    const decay = event.type === 'pointerup' ? Math.exp(-(event.timeStamp - d.time) / 55) : 0;
    const velocity = { x: d.velocity.x * decay, y: d.velocity.y * decay };
    release.current = { position, velocity };
    setCorner({
      left: position.x + position.width / 2 + velocity.x * 245 < bounds.x + bounds.width / 2,
      top: position.y + position.height / 2 + velocity.y * 245 < bounds.y + bounds.height / 2,
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (drag.current || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
      setCorner({ ...corner, left: event.key === 'ArrowLeft' });
    else setCorner({ ...corner, top: event.key === 'ArrowUp' });
  }

  function onClick(event: MouseEvent<HTMLButtonElement>) {
    if (!moved.current || event.detail === 0) open();
  }

  return {
    launcher,
    flight,
    corner: (corner.top ? 'top-' : 'bottom-') + (corner.left ? 'left' : 'right'),
    handlers: { onPointerDown, onPointerMove, onPointerUp: finish, onLostPointerCapture: finish, onKeyDown, onClick },
  };
}
