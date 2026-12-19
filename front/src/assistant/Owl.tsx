import { useEffect, useRef } from 'react';
import { animations, columns, rows } from './animations.json';
import atlas from './atlas.png';

type Motion = keyof typeof animations;

export function Owl({ action }: { action: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = ref.current!;
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const initial = Object.hasOwn(animations, action) ? (action as Motion) : 'idle';
    let timer: number;
    let cycles = 0;

    function show(name: Motion, index = 0) {
      const clip = animations[name];
      if (media.matches) index = clip.posterFrame;
      element.dataset.motion = name;
      element.style.backgroundPosition =
        (index * 100) / (columns - 1) + '% ' + (clip.row * 100) / (rows - 1) + '%';
      if (media.matches || document.hidden) return;
      timer = window.setTimeout(() => {
        if (index + 1 < clip.durationsMs.length) return show(name, index + 1);
        if (name === 'idle' && ++cycles % 2 === 0) return show('blink');
        show(clip.loop ? name : 'idle');
      }, clip.durationsMs[index]);
    }
    const restart = () => {
      clearTimeout(timer);
      show(initial);
    };
    restart();
    media.addEventListener('change', restart);
    document.addEventListener('visibilitychange', restart);
    return () => {
      clearTimeout(timer);
      media.removeEventListener('change', restart);
      document.removeEventListener('visibilitychange', restart);
    };
  }, [action]);
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className="owl-sprite"
      style={{ backgroundImage: 'url(' + atlas + ')', backgroundSize: columns * 100 + '% ' + rows * 100 + '%' }}
    />
  );
}
