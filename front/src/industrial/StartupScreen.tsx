import { useLayoutEffect } from 'react';
import { gsap } from 'gsap';
import { animations, columns, rows } from '../assistant/animations.json';

// Keep the first paint intact while React resolves the session and lazy login.
export function StartupScreen() {
  useLayoutEffect(() => {
    const screen = document.getElementById('dx-startup')!;
    screen.hidden = false;
    // A later login or logout can stall long after the entry HTML's timer ran.
    const retry = screen.querySelector('button')!;
    const timer = window.setTimeout(() => { retry.hidden = false; }, 4000);
    const motion = gsap.matchMedia();
    motion.add('(prefers-reduced-motion: no-preference)', () => {
      const owl = screen.querySelector('.dx-startup-owl');
      const play = gsap.timeline({ repeat: -1 });
      let time = 0;
      for (const clip of [animations.wave, animations.blueprint, animations.blink, animations.idle]) {
        clip.durationsMs.forEach((duration, frame) => {
          const x = frame * 100 / (columns - 1);
          const y = clip.row * 100 / (rows - 1);
          play.set(owl, { backgroundPosition: x + '% ' + y + '%' }, time);
          time += duration / 1000;
        });
      }
      // Destrabito hops as he waves, then settles in to read the plans.
      play.to(owl, { y: -12, rotation: -5, duration: .24, ease: 'power2.out' }, 0)
        .to(owl, { y: 0, rotation: 0, duration: .46, ease: 'bounce.out' }, .24)
        .to({}, { duration: .4 }, time);
      gsap.fromTo(screen.querySelector('.dx-startup-track i'), { xPercent: -150 }, {
        xPercent: 150, ease: 'sine.inOut', repeat: -1, yoyo: true, duration: 1.1,
      });
    });
    return () => {
      window.clearTimeout(timer);
      motion.revert();
      screen.hidden = true;
      retry.hidden = true;
    };
  }, []);
  return null;
}
