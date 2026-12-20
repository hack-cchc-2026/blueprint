'use client';

import {
  CheckCircle2,
  FastForward,
  MessageSquare,
  Pencil,
  PhoneCall,
  Play,
  ShieldAlert,
  Sparkles,
  Square,
  Terminal,
} from 'lucide-react';
import type { AutomationFlow } from '@/lib/types';

interface LiveAgentViewProps {
  flow: AutomationFlow;
  onStopAgent: (flowId: string) => Promise<void>;
  onLaunchAgent: (flowId: string) => Promise<void>;
  onEditFlow: (flowId: string) => void;
  onSimulateFollowUp: () => Promise<void>;
  busyAction: boolean;
}

export function LiveAgentView({
  flow,
  onStopAgent,
  onLaunchAgent,
  onEditFlow,
  onSimulateFollowUp,
  busyAction,
}: LiveAgentViewProps) {
  const isWorking =
    flow.status === 'active' ||
    flow.status === 'waiting_reply' ||
    flow.steps.some((s) => s.status === 'waiting_reply' || s.status === 'sent');
  const isResolved = flow.status === 'resolved';
  const activeCount = flow.steps.filter(
    (s) => s.status === 'waiting_reply' || s.status === 'sent',
  ).length;
  const answeredCount = flow.steps.filter((s) => s.status === 'answered').length;

  return (
    <div className="space-y-4">
      {/* Animated Agent Orchestration Stage */}
      <div className="rounded-[12px] border border-[#E2E0D8] bg-[#FAF9F6] p-4 overflow-hidden">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isWorking
                  ? 'bg-[#10B981] animate-pulse'
                  : isResolved
                    ? 'bg-[#157347]'
                    : 'bg-[#9CA3AF]'
              }`}
            />
            <span className="text-[12.5px] font-semibold text-[#17191C]">
              {isWorking
                ? `Agente activo · ${activeCount} en paralelo`
                : isResolved
                  ? 'Agente completado · Restricciones liberadas'
                  : 'Agente en espera · Listo para lanzar'}
            </span>
          </div>
          <span className="text-[11.5px] text-[#6B7280]">
            {answeredCount}/{flow.steps.length} respondidos
          </span>
        </div>

        {/* Central Hub + Animated SVG Lines + Parallel Contact Nodes */}
        <div className="flex flex-col items-center">
          {/* Central Agent Core */}
          <div className="relative flex items-center justify-center my-1">
            {isWorking && (
              <span className="absolute inset-0 rounded-full bg-[#1C3D8C]/20 animate-agent-ring" />
            )}
            <div
              className={`relative z-10 inline-flex items-center gap-2 px-4 py-2 rounded-full text-[12.5px] font-semibold shadow-sm border ${
                isWorking
                  ? 'bg-[#132347] text-white border-[#132347]'
                  : isResolved
                    ? 'bg-[#157347] text-white border-[#157347]'
                    : 'bg-white text-[#17191C] border-[#C8C5BA]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Agente Dextraba
            </div>
          </div>

          {/* Animated SVG Connector Fan */}
          <svg
            viewBox="0 0 400 36"
            className="w-full h-9 overflow-visible"
            preserveAspectRatio="none"
          >
            {flow.steps.map((step, idx) => {
              const count = flow.steps.length;
              const targetX =
                count === 1 ? 200 : 50 + (idx * 300) / Math.max(1, count - 1);
              const isStepActive =
                step.status === 'waiting_reply' || step.status === 'sent';
              const isStepDone = step.status === 'answered';
              const stroke = isStepDone
                ? '#157347'
                : isStepActive
                  ? step.channel === 'CALL'
                    ? '#1C3D8C'
                    : '#10B981'
                  : '#D5D2C7';

              return (
                <path
                  key={step.id}
                  d={`M 200 0 C 200 18, ${targetX} 18, ${targetX} 36`}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={isStepActive || isStepDone ? 2 : 1.25}
                  className={isStepActive ? 'animate-dash-flow' : ''}
                />
              );
            })}
          </svg>

          {/* Parallel Contact Cards */}
          <div className="w-full grid grid-cols-2 gap-2">
            {flow.steps.map((step) => {
              const isStepActive =
                step.status === 'waiting_reply' || step.status === 'sent';
              const isStepDone = step.status === 'answered';
              return (
                <div
                  key={step.id}
                  className={`p-2.5 rounded-[9px] border bg-white transition-all ${
                    isStepDone
                      ? 'border-[#B7E1C8] bg-[#EDF7F1]/50'
                      : isStepActive
                        ? 'border-[#1C3D8C]/50 shadow-xs'
                        : 'border-[#E2E0D8]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#17191C] truncate">
                      {step.channel === 'WHATSAPP' && (
                        <MessageSquare className="w-3.5 h-3.5 text-[#157347] shrink-0" />
                      )}
                      {step.channel === 'CALL' && (
                        <PhoneCall className="w-3.5 h-3.5 text-[#1C3D8C] shrink-0" />
                      )}
                      {step.channel === 'ESCALATE' && (
                        <ShieldAlert className="w-3.5 h-3.5 text-[#B42318] shrink-0" />
                      )}
                      <span className="truncate">{step.contactName}</span>
                    </span>
                    {isStepDone ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#157347] shrink-0" />
                    ) : isStepActive ? (
                      <span className="w-2 h-2 rounded-full bg-[#B84A0E] animate-ping shrink-0" />
                    ) : (
                      <span className="w-2 h-2 rounded-full bg-[#D5D2C7] shrink-0" />
                    )}
                  </div>
                  <div className="text-[11px] text-[#6B7280] mt-0.5 truncate">
                    {step.id.startsWith('step-rec-') && (
                      <span className="font-semibold text-[#B84A0E] mr-1">
                        {step.channel === 'ESCALATE' ? '[Escalamiento]' : '[Recuperación]'}
                      </span>
                    )}
                    {step.channel === 'CALL'
                      ? isStepActive
                        ? 'Llamada Twilio en curso...'
                        : isStepDone
                          ? 'Llamada respondida'
                          : 'Llamada Twilio'
                      : isStepActive
                        ? 'WhatsApp · esperando...'
                        : isStepDone
                          ? 'WhatsApp respondido'
                          : 'WhatsApp'}
                  </div>
                  {step.replyText && (
                    <div className="mt-1.5 text-[11px] text-[#157347] bg-[#EDF7F1] px-2 py-1 rounded truncate">
                      “{step.replyText}”
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Direct Agent Controls */}
        <div className="flex flex-wrap items-center gap-2 mt-4 pt-3 border-t border-[#E2E0D8]">
          {isWorking ? (
            <>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => onStopAgent(flow.id)}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[7px] bg-[#FEF3F2] border border-[#FECDCA] hover:bg-[#FEE4E2] text-[#B42318] text-[12px] font-semibold cursor-pointer disabled:opacity-50"
              >
                <Square className="w-3 h-3 fill-current" />
                Detener agente
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={onSimulateFollowUp}
                className="inline-flex items-center gap-1 h-8 px-3 rounded-[7px] bg-white border border-[#F5CBB0] text-[#B84A0E] hover:bg-[#FDF3EC] text-[12px] font-medium cursor-pointer disabled:opacity-50"
              >
                <FastForward className="w-3.5 h-3.5" />
                Simular +2h
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busyAction || isResolved}
              onClick={() => onLaunchAgent(flow.id)}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[7px] bg-[#132347] hover:bg-[#1C3263] text-white text-[12px] font-medium cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3 h-3 fill-current" />
              Lanzar agente en paralelo
            </button>
          )}
          <button
            type="button"
            onClick={() => onEditFlow(flow.id)}
            className="inline-flex items-center gap-1 h-8 px-3 rounded-[7px] bg-white border border-[#E2E0D8] hover:border-[#132347] text-[#17191C] text-[12px] font-medium cursor-pointer ml-auto"
          >
            <Pencil className="w-3 h-3" />
            Editar flujo
          </button>
        </div>
      </div>

      {/* Live Agent Logs Console */}
      <div className="rounded-[10px] border border-[#E2E0D8] bg-[#132347] text-[#E5E7EB] overflow-hidden">
        <div className="px-3.5 py-2 border-b border-white/10 flex items-center justify-between text-[11.5px]">
          <span className="inline-flex items-center gap-1.5 font-medium text-white">
            <Terminal className="w-3.5 h-3.5 text-[#34D399]" />
            Logs del agente en vivo
          </span>
          <span className="text-white/50 font-mono text-[10.5px]">
            {flow.logs.length} {flow.logs.length === 1 ? 'evento' : 'eventos'}
          </span>
        </div>
        <div className="p-3 space-y-1.5 max-h-52 overflow-y-auto font-mono text-[11.5px] leading-relaxed">
          {flow.logs.slice(0, 12).map((log, i) => (
            <div key={`${log.timestamp}-${i}`} className="flex items-start gap-2">
              <span className="text-white/40 shrink-0">
                {new Date(log.timestamp).toLocaleTimeString('es-CL', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </span>
              <span
                className={
                  log.tone === 'success'
                    ? 'text-[#6EE7B7]'
                    : log.tone === 'warn'
                      ? 'text-[#FCD34D]'
                      : log.tone === 'error'
                        ? 'text-[#FCA5A5]'
                        : 'text-[#E5E7EB]'
                }
              >
                {log.text}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
