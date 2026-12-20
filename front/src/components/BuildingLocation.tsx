import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { MapPin, X } from 'lucide-react';
import type { LngLat, Map as LibreMap, Marker } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { ProjectItem } from '../lib/api';
import { AddressSearch, maxLatitude, type Point } from './AddressSearch';

type Building = ProjectItem['buildings'][number];
type MapPoint = Point & { recenter?: boolean };

function coordinates(building?: Building): Point | undefined {
  if (building?.latitude == null || building.longitude == null) return;
  return { latitude: building.latitude, longitude: building.longitude };
}

function BuildingMap({ point, nearby, onPick }: {
  point?: MapPoint;
  nearby?: Point;
  onPick?: (point: Point) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const initial = useRef(point ?? nearby);
  const [view, setView] = useState<{ map: LibreMap; marker: Marker }>();
  const [failed, setFailed] = useState(false);
  const editable = !!onPick;
  const pick = useEffectEvent((position: LngLat) => {
    const { lng, lat } = position.wrap();
    onPick?.({
      longitude: Number(lng.toFixed(6)),
      latitude: Math.min(maxLatitude, Math.max(-maxLatitude, Number(lat.toFixed(6)))),
    });
  });

  useEffect(() => {
    let disposed = false;
    let map: LibreMap | undefined;
    let marker: Marker | undefined;
    async function start() {
      const [libre] = await Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css')]);
      if (disposed || !container.current) return;
      // Serve the prebuilt worker intact. Rebundling it drops local variables in production.
      libre.setWorkerUrl(workerUrl);
      const center = initial.current;
      map = new libre.Map({
        container: container.current,
        center: center ? [center.longitude, center.latitude] : [-70.65, -33.45],
        zoom: center ? 16 : 10,
        maxZoom: 19,
        attributionControl: false,
        locale: {
          'Map.Title': 'Mapa del edificio',
          'NavigationControl.ZoomIn': 'Acercar',
          'NavigationControl.ZoomOut': 'Alejar',
        },
        style: {
          version: 8,
          sources: {
            osm: {
              type: 'raster',
              tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
              tileSize: 256,
              maxzoom: 19,
            },
          },
          layers: [{ id: 'streets', type: 'raster', source: 'osm' }],
        },
      });
      map.on('error', () => setFailed(true));
      map.on('sourcedata', event => {
        if (event.sourceDataType === 'content') setFailed(false);
      });
      map.addControl(new libre.NavigationControl({ showCompass: false }));
      marker = new libre.Marker({ color: '#c24c00', draggable: editable });
      if (editable) {
        map.getCanvas().style.cursor = 'crosshair';
        map.on('click', event => pick(event.lngLat));
        marker.on('dragend', event => pick(event.target.getLngLat()));
      }
      setView({ map, marker });
    }
    start().catch(() => { if (!disposed) setFailed(true); });
    return () => {
      disposed = true;
      marker?.remove();
      map?.remove();
    };
  }, [editable]);

  useEffect(() => {
    if (!view) return;
    const { marker, map } = view;
    if (!point) {
      marker.remove();
      return;
    }
    const position: [number, number] = [point.longitude, point.latitude];
    marker.setLngLat(position).addTo(map);
    if (point.recenter || !map.getBounds().contains(position) || map.getZoom() < 14) {
      map.jumpTo({ center: position, zoom: 16 });
    }
  }, [view, point]);

  return (
    <div className="dx-location-map">
      <div ref={container} className="h-full" />
      <a className="absolute bottom-0 right-0 bg-white/90 px-1.5 text-xs leading-5"
        href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>
      {failed && <span role="status">No se pudo cargar el mapa. {editable && 'Puedes ingresar las coordenadas.'}</span>}
    </div>
  );
}

export function BuildingLocationFields({ building, project, field, onDirty, busy }: {
  building?: Building;
  project: ProjectItem;
  field: string;
  onDirty: () => void;
  busy: boolean;
}) {
  const [lat, setLat] = useState(String(building?.latitude ?? ''));
  const [lng, setLng] = useState(String(building?.longitude ?? ''));
  const [point, setPoint] = useState<MapPoint | undefined>(coordinates(building));
  const nearby = project.buildings.find(b => b.id !== building?.id && coordinates(b));

  function place(next?: MapPoint) {
    if (busy) return;
    setLat(String(next?.latitude ?? ''));
    setLng(String(next?.longitude ?? ''));
    setPoint(next);
    onDirty();
  }

  function preview() {
    const latitude = Number(lat);
    const longitude = Number(lng);
    setPoint(lat && lng && Math.abs(latitude) <= maxLatitude && Math.abs(longitude) <= 180
      ? { latitude, longitude } : undefined);
  }

  return (
    <div className="dx-location-fields">
      <AddressSearch initial={building?.location} field={field}
        onSelect={next => place({ ...next, recenter: true })} />
      <label>Latitud
        <input className={field} name="latitude" type="number" step="any" min={-maxLatitude} max={maxLatitude}
          value={lat} required={!!lng} onChange={event => setLat(event.target.value)} onBlur={preview} />
      </label>
      <label>Longitud
        <input className={field} name="longitude" type="number" step="any" min={-180} max={180}
          value={lng} required={!!lat} onChange={event => setLng(event.target.value)} onBlur={preview} />
      </label>
      <div className="dx-row">
        <span>Elige una dirección, marca el edificio en el mapa o ingresa sus coordenadas.</span>
        {(lat || lng) && <button type="button" onClick={() => place()}>Quitar punto</button>}
      </div>
      <BuildingMap point={point} nearby={coordinates(nearby)} onPick={place} />
    </div>
  );
}

export function BuildingLocation({ building }: { building: Building }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const point = coordinates(building);
  if (!point) return building.location || 'Por definir';
  const label = point.latitude + ', ' + point.longitude;
  return (
    <>
      {building.location || label}
      <button type="button" className="dx-view-location" onClick={() => {
        setOpen(true);
        dialog.current?.showModal();
      }}>
        <MapPin size={16} /> Ver en mapa
      </button>
      <dialog className="dx-dialog dx-location-dialog" ref={dialog} aria-label={'Ubicación de ' + building.name}
        onClose={() => setOpen(false)} onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
        {open && <div className="dx-dialog-body">
          <div className="dx-row">
            <h2>{building.name}</h2>
            <button type="button" className="dx-icon" aria-label="Cerrar" onClick={() => dialog.current?.close()}>
              <X />
            </button>
          </div>
          <div>{building.location}</div>
          <div className="mb-3 tabular-nums">{label}</div>
          <BuildingMap point={point} />
        </div>}
      </dialog>
    </>
  );
}
