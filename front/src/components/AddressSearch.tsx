import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { MapPin, Search } from 'lucide-react';
import { z } from 'zod';

export const maxLatitude = 85.051128;
export type Point = { latitude: number; longitude: number };
type Suggestion = { label: string; point: Point };

const feature = z.object({
  geometry: z.object({
    type: z.literal('Point'),
    coordinates: z.tuple([z.number().min(-180).max(180), z.number().min(-maxLatitude).max(maxLatitude)]),
  }),
  properties: z.object({
    name: z.string().optional(), street: z.string().optional(), housenumber: z.string().optional(),
    locality: z.string().optional(), district: z.string().optional(), city: z.string().optional(),
    state: z.string().optional(), country: z.string().optional(),
  }),
});

async function searchAddresses(query: string, signal: AbortSignal): Promise<Suggestion[]> {
  // Bias toward Santiago without sending the project's location or restricting other cities.
  const params = new URLSearchParams({ q: query, limit: '5', lat: '-33.45', lon: '-70.65' });
  const response = await fetch('https://photon.komoot.io/api/?' + params, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]),
    credentials: 'omit', referrerPolicy: 'no-referrer',
  });
  if (!response.ok) throw new Error('Address lookup failed');
  const { features } = z.object({ features: z.array(z.unknown()) }).parse(await response.json());
  const suggestions: Suggestion[] = [];
  for (const item of features) {
    const result = feature.safeParse(item);
    if (!result.success) continue;
    const { geometry, properties: p } = result.data;
    const [longitude, latitude] = geometry.coordinates;
    const street = [p.street, p.housenumber].filter(Boolean).join(' ');
    const parts = [p.name, street, p.locality, p.district, p.city || p.state, p.country];
    const label = [...new Set(parts.filter(Boolean))].join(', ').slice(0, 200);
    if (label && !suggestions.some(entry => entry.label === label)) {
      suggestions.push({ label, point: { latitude, longitude } });
    }
  }
  return suggestions;
}

export function AddressSearch({ initial, field, onSelect }: {
  initial?: string | null;
  field: string;
  onSelect: (point: Point) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(initial ?? '');
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<Suggestion[]>([]);
  const [active, setActive] = useState(-1);
  const [status, setStatus] = useState('');
  const open = query.trim().length >= 3;

  useEffect(() => {
    const field = input.current;
    if (open && field && field.getBoundingClientRect().bottom > window.innerHeight * 0.55) {
      field.scrollIntoView({ block: 'start' });
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const results = await searchAddresses(query.trim(), controller.signal);
        if (controller.signal.aborted) return;
        setOptions(results);
        setStatus(results.length ? '' : 'Sin resultados. Prueba con la comuna o marca el punto en el mapa.');
      } catch {
        if (!controller.signal.aborted) setStatus('Búsqueda no disponible. Puedes marcar el punto en el mapa.');
      }
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  function search(text: string) {
    setQuery(text);
    setOptions([]);
    setActive(-1);
    setStatus('Buscando direcciones…');
  }

  function select(option: Suggestion) {
    setValue(option.label);
    search('');
    onSelect(option.point);
    if (window.matchMedia('(pointer: coarse)').matches) input.current?.blur();
  }

  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (!open || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      search('');
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (options.length) select(options[Math.max(active, 0)]);
    } else if (options.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? (active + 1) % options.length
        : active <= 0 ? options.length - 1 : active - 1;
      setActive(next);
      document.getElementById(id + '-' + next)?.scrollIntoView({ block: 'nearest' });
    }
  }

  return (
    <div className="dx-address">
      <label htmlFor={id}>Dirección o referencia</label>
      <div className="relative">
        <Search size={16} aria-hidden="true" className="absolute left-3 top-3.5 text-[#536b7a]" />
        <input ref={input} id={id} className={field + ' pl-9'} name="location" value={value} maxLength={200}
          placeholder="Busca una calle, número y comuna" autoComplete="off" role="combobox"
          aria-autocomplete="list" aria-expanded={open} aria-controls={open ? id + '-list' : undefined}
          aria-activedescendant={active >= 0 ? id + '-' + active : undefined}
          onChange={event => { setValue(event.target.value); search(event.target.value); }}
          onBlur={() => search('')} onKeyDown={navigate} />
      </div>
      {open && (
        <div className="dx-address-results">
          {status && <div role="status">{status}</div>}
          <ul role="listbox" aria-label="Direcciones" id={id + '-list'}>
            {options.map((option, index) => (
              <li key={option.label} role="option" id={id + '-' + index} aria-selected={active === index}
                onMouseDown={e => e.preventDefault()} onClick={() => select(option)}>
                <MapPin size={16} aria-hidden="true" />{option.label}
              </li>
            ))}
          </ul>
          <small>Photon · © OpenStreetMap</small>
        </div>
      )}
    </div>
  );
}
