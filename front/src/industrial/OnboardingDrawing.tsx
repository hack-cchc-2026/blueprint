import { Fragment, memo, useLayoutEffect, useRef, type ReactNode } from 'react';
import { gsap } from 'gsap';
const loop = (n: number, func: (i: number) => ReactNode) =>
  Array.from({ length: n }, (_, i) => <Fragment key={i}>{func(i)}</Fragment>);
function Plate({ y = 0, thick = 7, light = false }) {
  return (
    <g transform={'translate(0 ' + y + ')'}>
      <path d="M-5 0L146-63L363 27L212 90Z" fill={light ? '#fbfdff' : '#e1f0fa'} />
      <path d="M-5 0L146-63L363 27L212 90Z" fill="url(#mesh)" stroke="none" />
      <path d={'M-5 0L212 90v' + thick + 'l-217-90Z'} fill="#f9fdff" />
      <path d={'M212 90L363 27v' + thick + 'L212 ' + (90 + thick) + 'Z'} fill="#a6c7dd" />
    </g>
  );
}
function Column({ x, y, h = 40, rods = false }: { x: number; y: number; h?: number; rods?: boolean }) {
  return (
    <g transform={'translate(' + x + ' ' + y + ')'}>
      <path d={'M-5 0v-' + h + 'l6 2.5v' + h + 'Z'} fill="#eff8fe" />
      <path d={'M1 2.5v-' + h + 'l5-2v' + h + 'Z'} fill="#91b7d0" />
      <path transform={'translate(0 -' + h + ')'} d="M-5 0l5-2 6 2.5-5 2Z" fill="#fff" />
      {rods && (
        <path
          transform={'translate(0 -' + h + ')'}
          d="M-3 0v-10M0 0v-13M3 1v-11m-7 5l7 2"
          strokeWidth=".85"
        />
      )}
    </g>
  );
}
function Room({
  dark,
  x,
  finished,
  balcony,
}: {
  dark?: boolean;
  x: number;
  finished: boolean;
  balcony: boolean;
}) {
  return (
    <g transform={'translate(' + x + ' 0)'}>
      <rect
        y="-38"
        width="40"
        height="38"
        fill={finished ? (dark ? '#7399b7' : '#accde0') : dark ? '#416683' : '#759ab4'}
      />
      {finished ? (
        <>
          <path d="M3-4v-31h34v31Z" fill={dark ? '#86acc7' : '#cae4f2'} />
          <path d="M4-4v-30h32M20-34v30" strokeWidth="2.2" />
          <path d="M5-4v-29h30M21-33v29" stroke="#fbfeff" strokeWidth="1.5" />
          <path d="M5-32h21L5-11z" fill="#fff" opacity=".4" stroke="none" />
          <path d="M0-39h4V0H0ZM36-39h4V0H36Z" fill="#f0f6fc" />
          {balcony && (
            <>
              <rect x="0" y="-15" width="40" height="15" fill="#daeaf6" />
              {loop(9, (i) => (
                <path d={'M' + (i * 4 + 4) + '-13V0'} strokeWidth=".8" />
              ))}
            </>
          )}
        </>
      ) : (
        <>
          <path d="M0-30h40v9L16-5H0Z" fill={dark ? '#6388a4' : '#92b4ca'} stroke="none" />
          <path d="M0-1l40-16V0Z" fill="#bdd9e9" stroke="none" />
          <path d="M10-38v29l6 2v-31" fill="#accbe0" />
          <path d="M0-15h40M0-8h40M20-15V0" stroke="#c95109" strokeWidth="1.45" />
        </>
      )}
    </g>
  );
}
function Level({ y, finished }: { y: number; finished: boolean }) {
  return (
    <g transform={'translate(0 ' + y + ')'}>
      <g transform="translate(6 1) skewY(22.52)">
        {loop(5, (i) => (
          <Room x={40 * i} finished={finished} balcony={i === 1 || i === 4} />
        ))}
      </g>
      <g transform="translate(351 27) scale(-1 1) skewY(22.52)">
        {loop(4, (i) => (
          <g transform={'translate(' + 34 * i + ' 0) scale(.85 1)'}>
            <Room x={0} dark finished={finished} balcony={i === 2} />
          </g>
        ))}
      </g>
      {!finished && (
        <>
          {loop(4, (i) => (
            <Column x={350 - i * 34} y={27 + i * 14} />
          ))}
          {loop(6, (i) => (
            <Column x={6 + i * 41.5} y={1 + i * 17.2} />
          ))}
        </>
      )}
      <Plate y={-46} light />
    </g>
  );
}
function Crane() {
  return (
    <g stroke="#a34407" strokeWidth="1.25" fill="#ffa049" strokeLinejoin="round">
      <g transform="translate(512 98)">
        <path
          d="M-24 360l37-13 43 19-36 14-44-17zM-24 363v10l44 18v-11m0 11 36-14v-11"
          fill="#c9dfeb"
          stroke="#537d9a"
        />
        {loop(10, (i) => (
          <g transform={'translate(0 ' + i * 37 + ')'}>
            <path d="M1 0l23 9v37L1 37ZM24 9l15-6v37l-15 6Z" fill="#fee8cd" fillOpacity=".42" />
            <path d="M2 3l20 41m0-33L2 36M25 11l13 28M38 5L25 44" stroke="#d56715" strokeWidth="2.6" />
            <path d="M0 0l24 9 16-6v4l-16 6L0 4ZM0 0h3v37H0ZM22 9h4v37h-4Z" />
            <path d="M38 3h3v37h-3Z" fill="#dd6310" />
          </g>
        ))}
        <path d="M-12-4h64v17l-19 6-45-10Z" />
        <path d="M33 19v-18l19-5v17Z" fill="#dc6209" />
      </g>
      <path d="M149 74L529 10l99 64M315 74l214-64 58 64" stroke="#425f76" fill="none" strokeWidth="1.65" />
      <path d="M510 78l17-69h5l15 69h-5l-13-60-14 60Z" />
      <path d="M515 70l25-16-18-13 11-10m-13 24 22 15" fill="none" stroke="#e17727" strokeWidth="2.5" />
      {loop(25, (i) => (
        <g transform={'translate(' + (128 + i * 21) + ' 74)'}>
          <path d="M0 17L10 0l11 17h-3L10 5 3 17Z" />
        </g>
      ))}
      <path d="M128 73h525v4H128ZM128 91h525v5H128Z" />
      <path
        d="M587 92v-29h64v29m-54-29v29m12-29v29m12-29v29m12-29v29m12-29v29"
        fill="#648398"
        stroke="#375873"
      />
      <path d="M483 89h26v30h-21l-5-8Z" fill="#ffa14b" />
      <path d="M485 92h14v17h-11l-3-6Zm17 0h5v17h-5Z" fill="#47687c" stroke="#243e50" />
      <path d="M477 122h38v4h-38Z" />
      <rect x="233" y="91" width="34" height="9" rx="1" />
    </g>
  );
}
function City() {
  return (
    <g strokeWidth=".85" stroke="#769eb5">
      <path
        d="M-60 335L50 245l21 9 38-58 24 29 62-65 23 22 17-3 73 69 34-29 35-12 15-22 11 9 20-15 7 10 13-6 40 38 36-19 33 19 34-43 20-13 35-51 44 57 14 8 37 55 102-52v240H-60Z"
        fill="#d8e9f3"
      />
      <path
        d="M-20 326l129-130-22 60 40-25-7 28 75-99-34 79 55-51-28 45 46-38 39 39M345 273l45-44 12-44-66 95m66-95 3 32 32-26-15 34 33-38m64 51 40-21-11 33 50-68-21 51 59-76 15-43-2 51-30 36 26-13-51 68 69-58-19 41 49-50 48 56"
        fill="#f8fcff"
      />
      <path
        d="M-40 262l63-46 74 69 60-19 165 71 103-39 14 7 91-65 37 12 39-22 13 2 68-41 51 29 128-67v244H-40Z"
        fill="#c8deec"
      />
      {loop(33, (i) => {
        const h = 22 + ((i * 67) % 98);
        return (
          <g transform={'translate(' + (i * 29 - 113) + ' ' + (391 - h) + ')'}>
            <rect width="31" height={h} fill="#e6f1f8" />
            <rect width="8" height={h} fill="#c3deee" />
            {loop(Math.floor(h / 8), (j) => (
              <path d={'M11 ' + (5 + j * 8) + 'h18'} />
            ))}
          </g>
        );
      })}
    </g>
  );
}
// Keep the static SVG out of the keystroke render path. Each step adds one storey.
export const OnboardingDrawing = memo(function OnboardingDrawing({ phase }: { phase: 0 | 1 | 2 }) {
  const el = useRef<SVGSVGElement>(null);
  const top = 456 - 46 * (3 + phase);
  const hookY = top - [164, 146, 94][phase];
  useLayoutEffect(() => {
    const media = gsap.matchMedia();
    media.add(
      '(prefers-reduced-motion: no-preference)',
      () => {
        const tl = gsap.timeline({ defaults: { ease: 'power2.out' } });
        tl.from('.new-level', { y: -12, opacity: 0, duration: 0.46, stagger: 0.09 })
          .from('.hoist', { y: -13, duration: 0.8, ease: 'power2.inOut' }, 0)
          .from(
            '.rope',
            { scaleY: 1 - 13 / (hookY - 99), transformOrigin: '50% 0%', duration: 0.8, ease: 'power2.inOut' },
            0,
          );
      },
      el,
    );
    return () => {
      media.revert();
    };
  }, [phase, hookY]);
  return (
    <svg className="scene" viewBox="0 0 700 604" fill="none" ref={el} aria-hidden="true">
      <defs>
        <pattern id="mesh" width="29" height="12" patternUnits="userSpaceOnUse">
          <path d="M0 0l29 12M0 12L29 0" stroke="#81a7be" strokeWidth=".6" />
        </pattern>
        <pattern id="shade" width="5" height="5" patternUnits="userSpaceOnUse">
          <path d="M0 5l5-5" stroke="#618fae" strokeWidth="1.5" />
        </pattern>
      </defs>
      <g opacity=".66">
        <City />
      </g>
      <g stroke="#759bb4" strokeWidth="1" strokeDasharray="7 5">
        <path d="M-180 334L609 662M-45 244L891 633M-45 191L891 580M-100 598L784 230M70 616L755 331M421 611L755 472M96 120V516M297 77V410M361 277v345M573 59V478" />
      </g>
      <g stroke="#5783a1" strokeLinejoin="round" strokeWidth="1.2">
        <path d="M42 463L342 338L657 469L357 594Z" fill="#d7e8f4" />
        <path d="M42 463L342 338L657 469L357 594Z" fill="url(#mesh)" />
        <path d="M55 463L342 344L643 469L357 588Z" />
        <path d="M66 453L302 355l295 121-233 99Z" fill="#accbdc" stroke="none" />
        <path d="M66 453L302 355l295 121-233 99Z" fill="url(#shade)" stroke="none" />
      </g>
      <Crane />
      <g stroke="#325976" strokeLinejoin="round" strokeWidth="1.25">
        <g transform="translate(128 456)">
          <Plate thick={11} />
          {loop(3 + phase, (i) => (
            <g className={i >= 2 + phase ? 'new-level' : ''} key={i + '-' + phase}>
              <Level y={-46 * i} finished={i < 2 + phase || phase === 2} />
            </g>
          ))}
        </g>
        <g transform={'translate(128 ' + top + ')'}>
          {phase < 2 ? (
            <g className="new-level">
              {loop(3, (j) =>
                loop(6, (i) =>
                  j === 1 && i >= 2 && i <= 3 ? null : (
                    <Column x={6 + i * 41.4 + 68 * j} y={1 + i * 17.2 - 28 * j} h={40} rods />
                  ),
                ),
              )}
              <path d="M139-20v-34l54-22 54 22v34L192 3Z" fill="#bdd6e7" />
              <path d="M139-54l54-22 54 22-55 23Z" fill="#f5faff" />
              <path d="M192-31V3l55-23v-34Z" fill="#8db2cc" />
              <path d="M149-16v-27l19 8v27" fill="#6a91aa" />
              <path
                d="M0 0L212 88l147-61M0-13l212 88 147-61M0-7l212 88 147-61"
                stroke="#da650d"
                strokeWidth="1.6"
              />
              {loop(11, (i) => (
                <path d={'M' + 21.2 * i + ' ' + 8.8 * i + 'v-15'} stroke="#b85307" />
              ))}
            </g>
          ) : (
            <g className="new-level">
              <path d="M0-6l212 88 147-61v6L212 88 0 0Z" fill="#fff" />
              <path d="M82 1v-30l59-25 91 38v30l-59 25Z" fill="#f9fcff" />
              <path d="M82-29l91 38 59-25v30l-59 25V9" fill="#a6c7dd" />
              <path d="M96 7v-24l16 7v24M205-39v-43m-12 10 24-10" />
            </g>
          )}
        </g>
        <g className="rope">
          <path d={'M245 99V' + hookY + 'h10V99'} strokeWidth="1.5" />
        </g>
        <g className="hoist">
          <g transform={'translate(250 ' + hookY + ')'}>
            <path d="M-8-5H8L3 6h-6ZM0 6v5c10 0 1 12-3 3" fill="#ff8425" />
            {phase !== 2 && (
              <>
                <path d="M-48 37L0 17l47 59M-43 37L0 17l40 59" />
                <path d="M-62 29l16-6L62 68v13l-16 6-108-45Z" fill="#f6fbff" />
                <path d="M-62 29L46 74l16-6v13l-16 6V74" fill="#86a9c2" />
                <path d="M-42 37v13m73 18v13" strokeWidth="3" stroke="#de6a12" />
              </>
            )}
          </g>
        </g>
        {loop(3, (i) => (
          <g transform={'translate(' + (479 + i * 26) + ' ' + (510 - 11 * i) + ')'}>
            <path d="M0 0l10-4 57 24v13l-10 4L0 13Z" fill="#f3faff" />
            <path d="M0 0l57 24 10-4v13l-10 4V24" fill="#a8c9dd" />
            <path d="M0 5l57 24M0 9l57 24" />
          </g>
        ))}
      </g>
      <g transform={'translate(83 ' + top + ')'} stroke="#527995" strokeWidth="1.1">
        <path
          d={
            'M-11 0h48M-11 ' +
            (456 - top) +
            'h48M0 0v' +
            (456 - top) +
            'M-6 6l12-12M-6 ' +
            (462 - top) +
            'l12-12'
          }
        />
        {loop(3 + phase, (i) => (
          <path d={'M-5 ' + i * 46 + 'h10'} />
        ))}
        <text
          fill="#406783"
          stroke="none"
          transform={'translate(-10 ' + (456 - top) / 2 + ') rotate(-90)'}
          fontFamily="monospace"
          fontSize="13"
          textAnchor="middle"
        >
          {(3 + phase) * 3} m
        </text>
      </g>
      {loop(4, (i) => (
        <g transform={'translate(' + (112 + 34 * i) + ' ' + (494 + 14 * i) + ')'}>
          <path d="M-9 0L0-4l10 4-10 5Z" fill="#314f69" />
          <path d="M-5 0l4-17h2L5 0Q0 4-5 0" fill="#fc7b20" stroke="#ac4f12" />
          <path d="M-3-6h6" stroke="white" strokeWidth="3" />
        </g>
      ))}
    </svg>
  );
});
