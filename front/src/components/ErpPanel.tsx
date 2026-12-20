import { FilterField, matchesQuery } from '../industrial/FilterField';
import { ViewSkeleton } from '../industrial/ViewSkeleton';
import { useEffect, useRef, useState } from 'react';
import { Building2, ExternalLink, Paperclip, Search, X } from 'lucide-react';
import { api, ApiError, type ErpPreview, type ProjectItem } from '../lib/api';

const field = 'block w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-sm text-[#17191C]';
const label = 'block min-w-0 space-y-1 font-medium text-[#4B525E]';
const action = 'h-10 px-4 rounded-[6px] bg-[#1C3D8C] hover:bg-[#153070] text-white font-medium inline-flex items-center justify-center gap-2 disabled:opacity-60';
const heading = 'text-base font-semibold text-[#132347]';
const quantity = new Intl.NumberFormat('es-CL', { maximumSignificantDigits: 15 });

function errorText(error: unknown) {
  return error instanceof ApiError ? error.message : 'No se pudo conectar con el ERP. Vuelve a intentarlo.';
}

export function ErpPanel({ projects }: { projects: ProjectItem[] }) {
  const [projectId, setProjectId] = useState(projects[0]?.id);
  const project = projects.find(p => p.id === projectId) ?? projects[0];
  if (!project) return <p>No hay obras con un ERP configurado para tu cuenta.</p>;

  const isLocalHost =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const erpConsoleUrl =
    import.meta.env.VITE_ERP_CONSOLE_URL ||
    (isLocalHost ? 'http://127.0.0.1:3910' : 'https://erp-mock-production.up.railway.app');

  return (
    <div className="rounded-lg border border-[#E2E0D8] bg-white text-[13px] text-[#4B525E]">
      <div className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-6 bg-[#EBF0FA] rounded-t-lg">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-[#132347]">
              <Building2 className="size-5" /> {project.erpName}
            </h2>
            <a
              href={erpConsoleUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-[5px] border border-[#B8C7E6] bg-white px-2.5 py-1 text-xs font-medium text-[#1C3D8C] hover:bg-[#F5F8FF]"
            >
              <span>Abrir consola ERP</span>
              <ExternalLink className="size-3.5" />
            </a>
          </div>
          <p>Consulta en vivo al ERP externo. Opera productos, stock y órdenes desde la consola del ERP.</p>
        </div>
        <div className={label + ' w-full sm:w-80'}>
          <label htmlFor="erp-project">Obra</label>
          <select id="erp-project" className={field} value={project.id} onChange={e => setProjectId(e.target.value)}>
            {projects.map(p => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}
          </select>
        </div>
      </div>
      <div key={project.id} className="divide-y divide-[#E2E0D8]">
        <SupplyPreview project={project} />
      </div>
    </div>
  );
}

function SupplyPreview({ project }: { project: ProjectItem }) {
  const projectId = project.id;
  const [file, setFile] = useState<File | null>(null);
  const [view, setView] = useState<{ data?: ErpPreview; loading?: boolean; error?: string }>({ loading: true });
  const fileInput = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    void consult(null);
    return () => pending.current?.abort();
  }, [projectId]);

  function resetPreview() {
    pending.current?.abort();
    setView({});
  }

  function chooseFile(next: File | null) {
    resetPreview();
    if (next && (!/\.(csv|xlsx)$/i.test(next.name) || next.size > 5 * 1024 * 1024)) {
      setView({ error: 'Selecciona un archivo CSV o XLSX de hasta 5 MiB.' });
      next = null;
    }
    if (!next && fileInput.current) fileInput.current.value = '';
    setFile(next);
  }

  async function consult(plan: File | null) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setView(previous => ({ data: previous.data, loading: true }));
    try {
      const data = await api.erpPreview(projectId, plan, controller.signal);
      if (!controller.signal.aborted) setView({ data });
    } catch (err) {
      if (!controller.signal.aborted) setView({ error: errorText(err) });
    }
  }

  return (
    <section className="space-y-4 p-4 sm:p-6">
      <div>
        <h3 className={heading}>Abastecimiento</h3>
        <p>Consulta bodega y órdenes de compra. Para calcular faltantes, adjunta el plan semanal.</p>
      </div>
      <form className="grid gap-3 items-end md:grid-cols-[1fr_auto]"
        onSubmit={e => { e.preventDefault(); void consult(file); }}>
        <div className="min-w-0 space-y-1">
          <label htmlFor="erp-plan" id="erp-plan-label" className="font-medium">Plan semanal</label>
          <span id="erp-formats" className="ml-2 text-xs">Opcional, CSV o XLSX de hasta 5 MiB</span>
          <div className="flex items-center gap-2">
            <input className="sr-only peer" id="erp-plan" aria-labelledby="erp-plan-label" aria-describedby="erp-formats"
              ref={fileInput} type="file" accept=".csv,.xlsx" onChange={e => chooseFile(e.target.files?.[0] ?? null)} />
            <label htmlFor="erp-plan" aria-hidden="true" className="flex min-w-0 flex-1 min-h-11 cursor-pointer items-center gap-2 rounded-[6px] border border-dashed border-[#9FB0CE] px-3 text-[#1C3D8C] hover:bg-[#EBF0FA] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2">
              <Paperclip className="size-4 shrink-0" /> <span className="truncate">{file?.name ?? 'Adjuntar archivo'}</span>
            </label>
            {file && <button type="button" onClick={() => chooseFile(null)} aria-label="Quitar archivo"
              title="Quitar archivo" className="p-3.5 hover:text-red-800"><X className="size-4" /></button>}
          </div>
        </div>
        <button className={action} type="submit" disabled={view.loading}>
          <Search className="size-4" />
          {view.loading ? 'Consultando…' : file ? 'Comparar con plan' : 'Actualizar ERP'}
        </button>
      </form>
      {view.error && <p role="alert" className="text-red-800">{view.error}</p>}
      {view.loading && !view.data && <ViewSkeleton view="erp-data" label="Consultando bodega y órdenes de compra…" />}
      {view.data && <SupplyResults data={view.data} project={project} />}
    </section>
  );
}

function SupplyResults({ data, project }: { data: ErpPreview; project: ProjectItem }) {
  const { items, orders, shortages, unmatched } = data;
  return (
    <div className="space-y-5" aria-live="polite">
      <p className="text-xs font-medium text-green-800">
        {data.source} · Consulta exitosa el {new Date(data.queriedAt).toLocaleString('es-CL')}
      </p>
      {shortages && (
        <div>
          <h4 className="font-semibold mb-2">Faltantes por partida</h4>
          {shortages.length > 0 && (
            <DataTable name="Faltantes por partida" columns={['Partida', 'Material', 'Requerido', 'Disponible', 'Faltante', 'Unidad', 'OC']}
              emphasis={{ Faltante: 'font-semibold bg-amber-50 text-amber-900' }}
              rows={shortages.map(row => ({
                key: row.wbsCode,
                cells: [row.wbsCode, row.materialName, row.requiredQty, row.availableQty, row.shortageQty, row.unit, row.poNumber ?? '—'],
              }))} />
          )}
          {!shortages.length && !unmatched?.length && <p className="font-medium text-green-800">0 faltantes</p>}
          {unmatched?.map(row => (
            <p key={row.wbsCode} className="text-amber-900">Sin datos de bodega para {row.wbsCode} ({row.materialName}).</p>
          ))}
        </div>
      )}
      <div className="grid gap-5 xl:grid-cols-[6fr_7fr]">
        <div className="min-w-0">
          <h4 className="font-semibold mb-2">Bodega</h4>
          <DataTable name="Bodega" columns={['SKU', 'Material', 'Disponible', 'Unidad']}
            rows={items.map(item => ({
              key: item.sku,
              cells: [item.sku, item.name, item.availableQty, item.unit],
            }))} />
        </div>
        <div className="min-w-0">
          <h4 className="font-semibold mb-2">Órdenes de compra</h4>
          <DataTable name="Órdenes de compra" columns={['OC', 'Proveedor', 'SKU', 'Pedido', 'Recibido', 'Saldo']}
            emphasis={{ Saldo: 'font-semibold' }}
            rows={orders.map((order, index) => ({
              key: order.poNumber + '/' + index,
              cells: [order.poNumber, order.supplierName, order.sku, order.orderedQty, order.receivedQty, order.remainingQty],
            }))} />
        </div>
      </div>
      {data.units && (
        <div>
          <h4 className="font-semibold mb-2">Unidades planificadas</h4>
          <DataTable name="Unidades planificadas" columns={['Código', 'Edificio', 'Piso', 'SKU']}
            rows={data.units.map(unit => ({
              key: unit.buildingCode + '/' + unit.code,
              cells: [unit.code, project.buildings.find(b => b.code === unit.buildingCode)?.name ?? unit.buildingCode,
                unit.floor, unit.sku],
            }))} />
        </div>
      )}
    </div>
  );
}

interface DataTableProps {
  name: string;
  columns: string[];
  rows: Array<{ key: string; cells: (string | number)[] }>;
  emphasis?: Record<string, string>;
}

function DataTable({ name, columns, rows, emphasis }: DataTableProps) {
  const [query, setQuery] = useState('');
  const visible = rows.filter(row => matchesQuery(query, row.cells));
  return (
    <div className="overflow-x-auto rounded-[6px] border border-[#E2E0D8]">
      {(rows.length > 5 || query) && <div className="p-2">
        <FilterField label={'Buscar en ' + name.toLowerCase()} value={query} onChange={setQuery} />
        {query && <p role="status" className="mt-2 text-xs">{visible.length} de {rows.length} registros</p>}
      </div>}
      <table aria-label={name} className="w-full max-md:table-fixed text-left text-[#17191C] tabular-nums [&_th]:font-medium [&_th]:px-2.5 [&_th]:py-1.5">
        <thead className="max-md:sr-only whitespace-nowrap bg-[#F6F5F1] text-[#4B525E]">
          <tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr>
        </thead>
        <tbody role="rowgroup" className="max-md:block divide-y divide-[#E2E0D8]">
          {visible.map(row => (
            <tr key={row.key} role="row" className="max-md:block max-md:py-1.5">
              {columns.map((column, index) => {
                const value = row.cells[index];
                return (
                  <td key={column} role="cell" className={`px-2.5 py-0.5 md:py-2 max-md:grid max-md:grid-cols-[5.5rem_1fr] ${emphasis?.[column] ?? ''}`}>
                    <span aria-hidden="true" className="md:hidden font-medium text-[#4B525E]">{column}</span>
                    <span className="max-md:wrap-anywhere">{typeof value === 'number' ? quantity.format(value) : value}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
