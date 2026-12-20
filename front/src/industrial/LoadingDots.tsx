import { useLayoutEffect, useRef } from 'react';
import { gsap } from 'gsap';

// For actions that keep their form visible while a request is in flight.
export function LoadingDots() {
  const dots = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const motion = gsap.matchMedia(dots);
    motion.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.timeline({ repeat: -1, repeatDelay: .24 })
        .to('i', { y: -4, duration: .21, ease: 'power2.out', stagger: .09 })
        .to('i', { y: 0, duration: .24, ease: 'bounce.out', stagger: .09 }, .21);
    });
    return () => motion.revert();
  }, []);
  return (
    <span ref={dots} aria-hidden="true" className="inline-flex h-4 items-center gap-0.5 [&>i]:size-1 [&>i]:rounded-full [&>i]:bg-current">
      <i /><i /><i />
    </span>
  );
}
