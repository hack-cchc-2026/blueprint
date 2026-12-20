'use client';

import { Building2, Database, ExternalLink, Package } from 'lucide-react';
import type { ErpSnapshot, ProjectState } from '@/lib/types';
import type { IntegrationStatus } from '@/lib/comms';

interface ObraGanttViewProps {
  state: ProjectState;
  erp: ErpSnapshot;
  integrations: IntegrationStatus;
}

export function ObraGanttView({ state, erp, integrations }: ObraGanttViewProps) {
  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      {/* Project Header Card */}
      <div className="p-5 rounded-[12px] bg-white border border-[#E2E0D8] flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Building2 className="w-5 h-5 text-[#132347]" />
            <h1 className="text-[20px] font-semibold text-[#17191C]">{state.project.name}</h1>
            <span className="text-[11.5px] font-mono px-2 py-0.5 rounded bg-[#FAF9F6] border border-[#E2E0D8] text-[#4B525E]">
              {state.project.code}
            </span>
          </div>
          <p className="text-[13px] text-[#4B525E]">{state.project.location}</p>
          <p className="text-[13px] text-[#4B525E] max-w-2xl">{state.project.description}</p>
        </div>

        <div className="flex flex-wrap gap-2 text-[12px]">
          <span
            className={`px-2.5 py-1 rounded-full border font-medium ${
              erp.online
                ? 'bg-[#EDF7F1] text-[#157347] border-[#B7E1C8]'
                : 'bg-[#FEF3F2] text-[#B42318] border-[#FECDCA]'
            }`}
          >
            Cordillera ERP: {erp.online ? 'Conectado' : 'Offline'}
          </span>
          <span
            className={`px-2.5 py-1 rounded-full border font-medium ${
              integrations.twilioConfigured
                ? 'bg-[#EBF0FA] text-[#1C3D8C] border-[#C5D4F2]'
                : 'bg-[#FAF9F6] text-[#6B7280] border-[#E2E0D8]'
            }`}
          >
            Twilio Voz: {integrations.twilioConfigured ? integrations.twilioPhoneNumber : 'Pendiente .env'}
          </span>
          <span
            className={`px-2.5 py-1 rounded-full border font-medium ${
              integrations.openaiConfigured
                ? 'bg-[#EDF7F1] text-[#157347] border-[#B7E1C8]'
                : 'bg-[#FAF9F6] text-[#6B7280] border-[#E2E0D8]'
            }`}
          >
            OpenAI: {integrations.openaiConfigured ? integrations.openaiModel : 'Modo reglas'}
          </span>
        </div>
      </div>

      {/* Live Cordillera ERP (Full width: Stock + Purchase Orders) */}
      <div className="p-5 rounded-[12px] bg-white border border-[#E2E0D8] space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Database className="w-4.5 h-4.5 text-[#1C3D8C]" />
            <h2 className="text-[16px] font-semibold text-[#17191C]">
              Cordillera ERP (En vivo)
            </h2>
          </div>
          <a
            href={erp.erpUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#1C3D8C] hover:underline"
          >
            Abrir consola ERP
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        {!erp.online ? (
          <div className="p-3.5 rounded-[8px] bg-[#FEF3F2] border border-[#FECDCA] text-[13px] text-[#B42318]">
            No se pudo consultar {erp.erpUrl}: {erp.error}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div>
              <h3 className="text-[12.5px] font-semibold text-[#4B525E] mb-2 flex items-center gap-1.5">
                <Package className="w-3.5 h-3.5" />
                Bodega {state.project.warehouseCode} ({erp.products.length} artículos)
              </h3>
              <div className="space-y-1.5 max-h-[320px] overflow-y-auto pr-1">
                {erp.products.map((p) => (
                  <div
                    key={p.code}
                    className="flex items-center justify-between px-3 py-2 rounded-[8px] bg-[#FAF9F6] border border-[#EFEDE7] text-[12.5px]"
                  >
                    <div>
                      <span className="font-mono font-semibold text-[#132347]">{p.code}</span>
                      <span className="text-[#4B525E] ml-2">{p.name}</span>
                    </div>
                    <span
                      className={`font-semibold shrink-0 ml-2 ${
                        p.availableStock > 0 ? 'text-[#157347]' : 'text-[#B42318]'
                      }`}
                    >
                      Disp: {p.availableStock} / Físico: {p.stock}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h3 className="text-[12.5px] font-semibold text-[#4B525E] mb-2">
                Órdenes de Compra ({erp.purchaseOrders.length})
              </h3>
              <div className="space-y-1.5 max-h-[320px] overflow-y-auto pr-1">
                {erp.purchaseOrders.map((po) => (
                  <div
                    key={`${po.series}-${po.number}`}
                    className="px-3 py-2 rounded-[8px] bg-[#FAF9F6] border border-[#EFEDE7] text-[12.5px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#17191C]">
                        {po.series}-{po.number} · {po.supplierName}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-white border border-[#E2E0D8] text-[#4B525E]">
                        {po.status}
                      </span>
                    </div>
                    {po.lines.map((l, idx) => (
                      <div key={idx} className="text-[12px] text-[#4B525E] mt-1">
                        {l.sku} ({l.description}): recibidos {l.receivedQty} de {l.orderedQty}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Carta Gantt Maestra */}
      <div className="p-5 rounded-[12px] bg-white border border-[#E2E0D8]">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-[16px] font-semibold text-[#17191C]">
              Carta Gantt Maestra (Inicio a Fin)
            </h2>
            <p className="text-[12.5px] text-[#4B525E]">
              Fuente base contra la cual se valida cada planificación semanal.
            </p>
          </div>
          <span className="text-[12px] text-[#6B7280]">{state.gantt.length} partidas maestras</span>
        </div>

        <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead className="sticky top-0 bg-white">
              <tr className="border-b border-[#E2E0D8] text-[#6B7280] text-[12px]">
                <th className="py-2 pr-3 font-medium">Código</th>
                <th className="py-2 pr-3 font-medium">Partida</th>
                <th className="py-2 pr-3 font-medium">Zona</th>
                <th className="py-2 pr-3 font-medium">Inicio</th>
                <th className="py-2 pr-3 font-medium">Término</th>
                <th className="py-2 font-medium w-44">Avance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EFE9]">
              {state.gantt.map((g) => (
                <tr key={g.id} className="hover:bg-[#FAF9F6]">
                  <td className="py-2.5 pr-3 font-mono text-[12px] font-semibold text-[#1C3D8C]">
                    {g.code}
                  </td>
                  <td className="py-2.5 pr-3 font-medium text-[#17191C]">{g.name}</td>
                  <td className="py-2.5 pr-3 text-[#4B525E]">{g.zone}</td>
                  <td className="py-2.5 pr-3 text-[#4B525E]">{g.startDate}</td>
                  <td className="py-2.5 pr-3 text-[#4B525E]">{g.endDate}</td>
                  <td className="py-2.5">
                    <div className="flex items-center gap-2">
                      <div className="flex-1 h-2 rounded-full bg-[#EFEDE7] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            g.progress === 100 ? 'bg-[#157347]' : 'bg-[#1C3D8C]'
                          }`}
                          style={{ width: `${g.progress}%` }}
                        />
                      </div>
                      <span className="text-[11.5px] text-[#4B525E] w-9 text-right">
                        {g.progress}%
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
