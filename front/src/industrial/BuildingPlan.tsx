import { memo, useId, useLayoutEffect, useRef, useState } from 'react';
import { Maximize2, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { ProjectItem } from '../lib/api';
import { reveal } from './motion';

type Building = ProjectItem['buildings'][number];
type Props = {
  buildings: Building[];
  highlighted?: string;
  onHighlight: (id?: string) => void;
  onSelect: (building: Building) => void;
};

const seq = (n: number) => Array.from({ length: n }, (_, i) => i);
const Tower = memo(function Tower({ id, levels }: { id: string; levels: number }) {
  const floorId = 'floor-' + useId().replace(/[^a-z0-9]/gi, '');
  return (
    <g stroke="#325a76" strokeWidth=".82" strokeLinejoin="round">
      <path
        transform={`translate(0 ${levels * 17 - 119})`}
        d="M0 120l-46-17 75-30 147 56-76 32z"
        fill="#cadfeb"
        stroke="none"
        opacity=".8"
      />
      <path
        transform={`translate(0 ${levels * 17 - 119})`}
        d="M0 120l-46-17 75-30 147 56-76 32z"
        fill={`url(#${id}-hatch)`}
        stroke="none"
      />
      {[
        [0, 1, 100, 5],
        [100, -1, 72, 4],
      ].map(([x, sign, w, n]) => (
        <g key={x} transform={'translate(' + x + ' ' + x * 0.38 + ') matrix(1 ' + sign * 0.38 + ' 0 1 0 0)'}>
          <rect width={w} height={levels * 17} fill={sign === 1 ? '#eaf4fb' : '#afcee1'} />
          <defs>
            <g id={floorId + '-' + x}>
              {seq(n).map((j) => (
                <g key={j} transform={'translate(' + (j * w) / n + ' 0)'}>
                  <rect
                    x="3"
                    y="3"
                    width={w / n - 6}
                    height="10.5"
                    strokeWidth=".65"
                    fill={sign === 1 ? '#aacde4' : '#719ab6'}
                  />
                  <path d={'M4 13V4h' + (w / n - 7)} strokeWidth="1.4" stroke="#507992" />
                  <path
                    d={'M' + (w / n) * 0.48 + ' 4v9 M' + (w / n) * 0.55 + ' 4v9'}
                    strokeWidth=".52"
                    stroke="#eff9ff"
                  />
                  <path d={'M1 14V2 M' + (w / n - 1) + ' 14V2'} strokeWidth=".45" opacity=".52" />
                  {((j === 1 && sign === 1) || (sign === -1 && j === 2)) && (
                    <g>
                      <rect x="-1" width={w / n + 2} y="10" height="5" fill="#edf8ff" strokeWidth=".55" />
                      <path d="M2 10v5m3-5v5m3-5v5m3-5v5m3-5v5m3-5v5" strokeWidth=".42" />
                    </g>
                  )}
                </g>
              ))}
              <rect width={w} height="2.6" y="14.4" fill={sign === 1 ? 'white' : '#e3f3fc'} />
            </g>
          </defs>
          {seq(levels).map((k) => (
            <use key={k} href={'#' + floorId + '-' + x} y={k * 17} />
          ))}
        </g>
      ))}
      <path d="M0 0l72-27.36 100 38-72 27.36z" fill="#faffff" />
      <path d="M6 0l66-24.9 94 35.6-66 24.9z" fill="#dfedf6" strokeWidth=".65" />
      <path d="M6 0l4 1.6L72-22l90 34.2 4-1.5-94-35.6Z" fill="#98bbd3" strokeWidth=".45" />
      <path
        d="M22 6l64-24m-45 31 64-24m-45 31 64-24M79 27l64-24M27-5l92 34M42-12l94 35M59-18l94 35"
        strokeWidth=".35"
        opacity=".7"
      />
      <path d="M47 6v-10l19-7 36 13v11l-19 7z" fill="#f9fdff" />
      <path d="M47-4l36 14 19-8M83 20V10l19-8v11z" fill="#b5d3e7" />
      <path d="M53-4l13-5 29 11-12 5Z" fill="#d5e6f2" strokeWidth=".5" />
      <path d="M54 8V1l6 2v7M121 8V-4m-5 2 10-4m-5 0V-8M31 3v-14m-5 3 10-4" strokeWidth=".75" />
      <path d="M91-9l11-4 10 4v5l-10 4-11-4zM91-9l11 4v5m0-5 10-4" fill="#fff" />
    </g>
  );
});
// Reuse the isometric floor module and fit each elevation into the same drawing area.
function Drawing({ buildings, onSelect, highlighted, onHighlight }: Props) {
  const id = 'plan-' + useId().replace(/[^a-z0-9]/gi, '');
  const single = buildings.length === 1;
  return (
    <svg
      viewBox={single ? '106 0 308 267' : '0 0 520 267'}
      className="dx-drawing"
      fill="none"
      role="group"
      aria-label="Plano de edificios"
    >
      <defs>
        <pattern
          id={id + '-hatch'}
          width="4"
          height="4"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(32)"
        >
          <path d="M0 0v4" stroke="#83a9bf" strokeWidth="1" />
        </pattern>
      </defs>
      <g stroke="#759cb2" strokeWidth=".72">
        <path
          d="M4 145l288 109M21 116l349 133M57 79l428 162M122 71l395 149M3 209l294-111M42 243 479 78M170 264l343-130M335 265l179-68"
          strokeDasharray="5 5"
        />
        <path d="M24 185 169 130 454 238M29 183l166 63 119-45M56 174l104 40 94-35M259 203l104 40 100-38" />
      </g>
      {buildings.map((building, i) => {
        const x = single ? 173 : i ? 268 : 65;
        const baseline = single ? 190 : i ? 203 : 174;
        const levels = Math.max(building.floors, 1);
        const height = Math.min(levels * 17, 119);
        const label = building.code;
        return (
          <g key={building.id}>
            <g transform={`translate(${x - 26} ${baseline - height})`} stroke="#759cb2" strokeWidth=".8">
              <path d={`M0 0v${height}m-7 0h14M-7 0h14M-4 4l8-8m-8 ${height}l8-8`} />
              {seq(levels - 1).map((k) => (
                <path key={k} d={`M-3 ${((k + 1) * height) / levels}h6`} />
              ))}
              <text
                transform={`translate(-6 ${height / 2}) rotate(-90)`}
                textAnchor="middle"
                fontSize="10"
                fill="#476d87"
                stroke="none"
              >
                {building.floors} P
              </text>
            </g>
            <g
              className="dx-tower"
              transform={`translate(${x} ${baseline - height})`}
              role="button"
              tabIndex={0}
              aria-label={`Ver ficha de ${building.name}, ${building.floors} pisos`}
              data-highlight={highlighted === building.id}
              onFocus={() => onHighlight(building.id)}
              onBlur={() => onHighlight()}
              onMouseEnter={() => onHighlight(building.id)}
              onMouseLeave={() => onHighlight()}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  if (!event.repeat) onSelect(building);
                }
              }}
              onClick={() => onSelect(building)}
            >
              <title>
                {building.name} · {building.floors} pisos
              </title>
              <g transform={`scale(1 ${height / (levels * 17)})`}>
                <Tower id={id} levels={levels} />
              </g>
              <path d="M115 -9l30-30h59" stroke="#d85d0e" strokeWidth="1.3" />
              <circle cx="115" cy="-9" r="4" fill="#ff812d" stroke="white" />
              <text
                x="202"
                y="-44"
                textAnchor="end"
                fill="#173346"
                fontSize="15"
                fontWeight="bold"
                textLength={label.length > 13 ? 120 : undefined}
                lengthAdjust="spacingAndGlyphs"
              >
                {label}
              </text>
            </g>
          </g>
        );
      })}
    </svg>
  );
}

export function BuildingPlan({ buildings, onSelect, highlighted, onHighlight }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const center = useRef({ x: 0.5, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const pairs = seq(Math.ceil(buildings.length / 2)).map((i) => buildings.slice(2 * i, 2 * i + 2));
  useLayoutEffect(() => {
    if (expanded) return reveal(dialog.current, 'sheet');
  }, [expanded]);

  // Preserve the point under the centre of the viewport, even after panning.
  function zoomTo(next: number) {
    const node = viewport.current;
    if (!node) return;
    center.current = {
      x: (node.scrollLeft + node.clientWidth / 2) / node.scrollWidth,
      y: (node.scrollTop + node.clientHeight / 2) / node.scrollHeight,
    };
    setZoom(next);
  }
  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    node.scrollLeft = center.current.x * node.scrollWidth - node.clientWidth / 2;
    node.scrollTop = center.current.y * node.scrollHeight - node.clientHeight / 2;
  }, [expanded, zoom]);

  function plan(large: boolean) {
    return (
      <div className="dx-blueprint" style={{ width: (large ? zoom : 1) * 100 + '%' }}>
        {pairs.map((pair) => (
          <Drawing
            key={pair[0].id}
            buildings={pair}
            highlighted={highlighted}
            onHighlight={onHighlight}
            onSelect={(b) => {
              dialog.current?.close();
              onSelect(b);
            }}
          />
        ))}
      </div>
    );
  }
  return (
    <div className="dx-map">
      <div className="dx-scroll">{plan(false)}</div>
      <button
        type="button"
        aria-label="Ampliar plano"
        className="dx-icon dx-expand"
        onClick={() => {
          center.current = { x: 0.5, y: 0 };
          setZoom(window.matchMedia('(max-width: 730px)').matches ? 1.5 : 1);
          setExpanded(true);
          dialog.current?.showModal();
        }}
      >
        <Maximize2 size={16} />
      </button>
      <dialog
        className="dx-dialog dx-plan-dialog"
        ref={dialog}
        aria-label="Vista de edificios"
        onClose={() => setExpanded(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <div className="dx-dialog-body">
          <div className="dx-row">
            <h2>Edificios</h2>
            <button
              type="button"
              className="dx-icon"
              aria-label="Cerrar"
              onClick={() => dialog.current?.close()}
            >
              <X />
            </button>
          </div>
          <p>Selecciona un edificio para ver su ficha.</p>
          {expanded && <div className="dx-scroll" ref={viewport}>{plan(true)}</div>}
          <div className="dx-zoom">
            <button
              type="button"
              className="dx-icon"
              aria-label="Alejar"
              disabled={zoom <= 1}
              onClick={() => zoomTo(zoom - 0.5)}
            >
              <ZoomOut />
            </button>
            <code aria-live="polite">{zoom * 100}%</code>
            <button
              type="button"
              className="dx-icon"
              aria-label="Acercar"
              disabled={zoom >= 2.5}
              onClick={() => zoomTo(zoom + 0.5)}
            >
              <ZoomIn />
            </button>
            <button type="button" className="dx-reset-zoom" disabled={zoom === 1} onClick={() => zoomTo(1)}>
              Ajustar
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
