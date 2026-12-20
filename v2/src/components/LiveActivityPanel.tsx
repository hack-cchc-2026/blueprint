'use client';

import {
  Activity,
  CheckCircle2,
  Clock,
  MessageSquare,
  PhoneCall,
  ShieldAlert,
  X,
  Zap,
} from 'lucide-react';
import type { AutomationFlow } from '@/lib/types';

interface LiveActivityPanelProps {
  open: boolean;
  onClose: () => void;
  automations: AutomationFlow[];
  lastMonitorRunAt?: string;
  onOpenAutomation: (id: string) => void;
  onSimulateFollowUp: () => Promise<void>;
  busyAction: boolean;
}

export function LiveActivityPanel({
  open,
  onClose,
  automations,
  lastMonitorRunAt,
  onOpenAutomation,
  onSimulateFollowUp,
  busyAction,
}: LiveActivityPanelProps) {
  if (!open) return null;

  const activeSteps = automations.flatMap((flow) =>
    flow.steps
      .filter((s) => s.status === 'waiting_reply' || s.status === 'sent' || s.status === 'answered')
      .map((s) => ({ flow, step: s })),
  );

  const allLogs = automations
    .flatMap((flow) =>
      flow.logs.map((log) => ({
        ...log,
        flowId: flow.id,
        taskTitle: flow.taskTitle,
      })),
    )
    .sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1))
    .slice(0, 25);

  return (
    <div className="fixed right-4 bottom-4 top-20 z-40 w-[390px] max-w-[calc(100vw-2rem)] rounded-[12px] bg-white border border-[#C8C5BA] shadow-2xl flex flex-col overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 bg-[#132347] text-white flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-[#34D399] animate-pulse" />
          <Activity className="w-4 h-4" />
          <span className="text-[13.5px] font-semibold">Agente Autónomo — En Vivo</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-white/10 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Live status summary */}
      <div className="px-4 py-2.5 bg-[#FAF9F6] border-b border-[#E2E0D8] space-y-2 text-[11.5px] text-[#4B525E]">
        <div className="flex items-center justify-between">
          <span>Sync en vivo cada 4s · Reintento auto cada 2h</span>
          {lastMonitorRunAt && (
            <span>
              ERP:{' '}
              {new Date(lastMonitorRunAt).toLocaleTimeString('es-CL', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>
          )}
        </div>
        {activeSteps.some((x) => x.step.status === 'waiting_reply') && (
          <button
            type="button"
            disabled={busyAction}
            onClick={onSimulateFollowUp}
            className="w-full h-8 rounded-[6px] bg-[#FDF3EC] border border-[#F5CBB0] hover:bg-[#FCE6D6] text-[#B84A0E] text-[12px] font-semibold cursor-pointer disabled:opacity-50"
          >
            ⏩ Simular +2h sin respuesta → Escalar a Jefatura
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Parallel Channels Active Right Now */}
        <div>
          <div className="text-[12px] font-semibold text-[#17191C] mb-2 flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-[#1C3D8C]" />
            Canales en paralelo ({activeSteps.length})
          </div>
          {activeSteps.length === 0 ? (
            <div className="p-3 rounded-[8px] bg-[#FAF9F6] border border-[#E2E0D8] text-[12px] text-[#6B7280]">
              Sin gestiones activas. Activa una automatización para disparar WhatsApp y Llamadas en
              paralelo.
            </div>
          ) : (
            <div className="space-y-2">
              {activeSteps.map(({ flow, step }) => {
                const isDone = step.status === 'answered';
                return (
                  <button
                    key={`${flow.id}-${step.id}`}
                    type="button"
                    onClick={() => onOpenAutomation(flow.id)}
                    className={`w-full text-left p-2.5 rounded-[8px] border text-[12px] transition-colors cursor-pointer ${
                      isDone
                        ? 'bg-[#EDF7F1]/70 border-[#B7E1C8]'
                        : 'bg-[#FDF3EC]/70 border-[#F5CBB0]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#17191C]">
                        {step.channel === 'WHATSAPP' && (
                          <MessageSquare className="w-3.5 h-3.5 text-[#157347]" />
                        )}
                        {step.channel === 'CALL' && (
                          <PhoneCall className="w-3.5 h-3.5 text-[#1C3D8C]" />
                        )}
                        {step.channel === 'ESCALATE' && (
                          <ShieldAlert className="w-3.5 h-3.5 text-[#B42318]" />
                        )}
                        {step.contactName} ({step.channel === 'CALL' ? 'Llamada' : 'WhatsApp'})
                      </span>
                      <span
                        className={`text-[10.5px] font-semibold px-1.5 py-0.5 rounded-full ${
                          isDone
                            ? 'bg-[#157347] text-white'
                            : 'bg-[#B84A0E] text-white'
                        }`}
                      >
                        {isDone ? 'Respondido' : 'En curso'}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#4B525E] mt-1 truncate">
                      {flow.taskTitle}
                    </div>
                    {step.replyText && (
                      <div className="text-[11.5px] text-[#157347] font-medium mt-1">
                        “{step.replyText}”
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Chronological Real-Time Event Feed */}
        <div>
          <div className="text-[12px] font-semibold text-[#17191C] mb-2 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[#4B525E]" />
            Bitácora en tiempo real
          </div>
          <div className="space-y-2">
            {allLogs.map((log, idx) => (
              <div
                key={`${log.timestamp}-${idx}`}
                className="p-2.5 rounded-[8px] bg-[#FAF9F6] border border-[#E2E0D8] text-[12px]"
              >
                <div className="flex items-center justify-between text-[10.5px] text-[#6B7280] mb-0.5">
                  <span className="font-medium text-[#1C3D8C] truncate max-w-[230px]">
                    {log.taskTitle}
                  </span>
                  <span>
                    {new Date(log.timestamp).toLocaleTimeString('es-CL', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                </div>
                <div className="text-[#17191C] leading-snug flex items-start gap-1.5">
                  {log.tone === 'success' && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#157347] shrink-0 mt-0.5" />
                  )}
                  <span>{log.text}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
