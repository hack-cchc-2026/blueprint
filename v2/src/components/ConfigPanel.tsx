'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Loader2,
  MessageSquare,
  PhoneCall,
  Power,
  QrCode,
  RefreshCw,
  Send,
  Sparkles,
} from 'lucide-react';
import type { Contact, ErpSnapshot, LearnedRestrictionTemplate } from '@/lib/types';
import type { IntegrationStatus } from '@/lib/comms';
import type { WaStatusSnapshot } from '@/lib/whatsapp';

interface ConfigPanelProps {
  contacts: Contact[];
  erp: ErpSnapshot;
  integrations: IntegrationStatus;
  learnedTemplates: LearnedRestrictionTemplate[];
  onRefreshApp: () => Promise<void>;
}

export function ConfigPanel({
  contacts,
  erp,
  integrations,
  learnedTemplates,
  onRefreshApp,
}: ConfigPanelProps) {
  const [wa, setWa] = useState<WaStatusSnapshot | null>(null);
  const [busyWa, setBusyWa] = useState(false);
  const [testContactId, setTestContactId] = useState(contacts[3]?.id || contacts[0]?.id || '');
  const [testMsg, setTestMsg] = useState(
    'Hola, prueba de conexión real desde Dextraba v2 (Planificación 3 Semanas).',
  );
  const [testFeedback, setTestFeedback] = useState<string | null>(null);
  const [health, setHealth] = useState<{
    database?: { connected: boolean; engine: string };
    scheduler?: {
      running: boolean;
      withinBusinessHours: boolean;
      businessHours: { enabled: boolean; startHour: number; endHour: number; timezone: string };
    };
    security?: { requireAuth: boolean; requireTwilioSignature: boolean };
  } | null>(null);

  const fetchWa = useCallback(async () => {
    const [waRes, healthRes] = await Promise.all([
      fetch('/api/whatsapp', { cache: 'no-store' }),
      fetch('/api/health', { cache: 'no-store' }),
    ]);
    if (waRes.ok) {
      const data = (await waRes.json()) as WaStatusSnapshot;
      setWa(data);
    }
    if (healthRes.ok) {
      setHealth(await healthRes.json());
    }
  }, []);

  async function handleToggleBusinessHours() {
    if (!health?.scheduler) return;
    const nextEnabled = !health.scheduler.businessHours.enabled;
    const res = await fetch('/api/settings/business-hours', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: nextEnabled }),
    });
    if (res.ok) {
      await fetchWa();
      await onRefreshApp();
    }
  }

  useEffect(() => {
    fetchWa();
    const timer = setInterval(fetchWa, 2500);
    return () => clearInterval(timer);
  }, [fetchWa]);

  async function handleConnect() {
    setBusyWa(true);
    setTestFeedback(null);
    try {
      const res = await fetch('/api/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'connect' }),
      });
      if (res.ok) {
        const data = (await res.json()) as WaStatusSnapshot;
        setWa(data);
      }
    } finally {
      setBusyWa(false);
    }
  }

  async function handleDisconnect() {
    setBusyWa(true);
    try {
      const res = await fetch('/api/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'disconnect' }),
      });
      if (res.ok) {
        const data = (await res.json()) as WaStatusSnapshot;
        setWa(data);
        await onRefreshApp();
      }
    } finally {
      setBusyWa(false);
    }
  }

  async function handleSendTest() {
    const contact = contacts.find((c) => c.id === testContactId);
    if (!contact || !testMsg.trim()) return;
    setBusyWa(true);
    setTestFeedback(null);
    try {
      const res = await fetch('/api/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test',
          phone: contact.phone,
          contactName: contact.name,
          message: testMsg.trim(),
        }),
      });
      const result = (await res.json()) as {
        sent?: boolean;
        error?: string;
        status?: WaStatusSnapshot;
      };
      if (result.status) setWa(result.status);
      setTestFeedback(
        result.sent
          ? `Mensaje real enviado a ${contact.name} (${contact.phone}).`
          : result.error || 'No se pudo enviar el mensaje.',
      );
    } finally {
      setBusyWa(false);
    }
  }

  const waStatus = wa?.status || 'idle';

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-6">
      <div>
        <h1 className="text-[20px] font-semibold text-[#17191C]">
          Configuración de Canales y Aprendizaje IA
        </h1>
        <p className="text-[13px] text-[#4B525E] mt-0.5">
          Conecta WhatsApp Web escaneando el código QR para enviar mensajes reales y recibir
          respuestas que liberan restricciones automáticamente.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* WhatsApp Web QR Card */}
        <div className="lg:col-span-7 p-5 rounded-[12px] bg-white border border-[#E2E0D8] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-[8px] bg-[#EDF7F1] text-[#157347] flex items-center justify-center">
                <MessageSquare className="w-4.5 h-4.5" />
              </div>
              <div>
                <h2 className="text-[15.5px] font-semibold text-[#17191C]">
                  WhatsApp Web (whatsapp-web.js)
                </h2>
                <p className="text-[12px] text-[#6B7280]">
                  Sesión local persistida para envíos y recepción en tiempo real
                </p>
              </div>
            </div>

            <span
              className={`text-[12px] font-medium px-2.5 py-1 rounded-full border ${
                waStatus === 'ready'
                  ? 'bg-[#EDF7F1] text-[#157347] border-[#B7E1C8]'
                  : waStatus === 'qr' || waStatus === 'initializing' || waStatus === 'authenticated'
                    ? 'bg-[#FDF3EC] text-[#B84A0E] border-[#F5CBB0]'
                    : 'bg-[#FAF9F6] text-[#4B525E] border-[#E2E0D8]'
              }`}
            >
              {waStatus === 'ready'
                ? 'Conectado'
                : waStatus === 'qr'
                  ? 'Esperando escaneo QR'
                  : waStatus === 'initializing'
                    ? 'Iniciando navegador...'
                    : waStatus === 'authenticated'
                      ? 'Autenticado...'
                      : 'Desconectado'}
            </span>
          </div>

          {wa?.lastError && (
            <div className="p-3 rounded-[8px] bg-[#FEF3F2] border border-[#FECDCA] text-[12.5px] text-[#B42318]">
              {wa.lastError}
            </div>
          )}

          {/* QR / Status area */}
          <div className="p-5 rounded-[10px] bg-[#FAF9F6] border border-[#E2E0D8] flex flex-col items-center justify-center text-center min-h-[240px]">
            {waStatus === 'ready' ? (
              <div className="space-y-2.5">
                <CheckCircle2 className="w-11 h-11 text-[#157347] mx-auto" />
                <div className="text-[15px] font-semibold text-[#17191C]">
                  WhatsApp conectado: {wa?.connectedName || 'Cuenta activa'}
                </div>
                <div className="text-[13px] font-mono text-[#157347]">
                  {wa?.connectedPhone}
                </div>
                <p className="text-[12.5px] text-[#4B525E] max-w-md">
                  Las automatizaciones enviarán mensajes reales desde este número y cualquier
                  respuesta de Pancho, Miguel, Cristopher o Claudio actualizará las restricciones
                  automáticamente.
                </p>
                <button
                  type="button"
                  disabled={busyWa}
                  onClick={handleDisconnect}
                  className="mt-2 inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[7px] bg-white border border-[#FECDCA] text-[#B42318] text-[12.5px] font-medium cursor-pointer"
                >
                  <Power className="w-3.5 h-3.5" />
                  Desconectar sesión
                </button>
              </div>
            ) : wa?.qrDataUrl ? (
              <div className="space-y-3">
                <img
                  src={wa.qrDataUrl}
                  alt="Código QR de WhatsApp Web"
                  className="w-56 h-56 rounded-[10px] border border-[#E2E0D8] bg-white p-2 mx-auto"
                />
                <div className="text-[13px] font-semibold text-[#17191C]">
                  Escanea este QR con tu WhatsApp
                </div>
                <p className="text-[12px] text-[#4B525E] max-w-sm">
                  Abre WhatsApp en tu teléfono → <strong>Dispositivos vinculados</strong> →{' '}
                  <strong>Vincular un dispositivo</strong> y apunta al código.
                </p>
              </div>
            ) : waStatus === 'initializing' || waStatus === 'authenticated' ? (
              <div className="space-y-2.5">
                <Loader2 className="w-8 h-8 text-[#1C3D8C] animate-spin mx-auto" />
                <div className="text-[13.5px] font-medium text-[#17191C]">
                  {waStatus === 'authenticated'
                    ? 'Sesión autenticada, cargando chats...'
                    : 'Levantando WhatsApp Web y generando código QR...'}
                </div>
                <p className="text-[12px] text-[#6B7280]">Esto suele tardar entre 5 y 15 segundos.</p>
              </div>
            ) : (
              <div className="space-y-3">
                <QrCode className="w-10 h-10 text-[#6B7280] mx-auto" />
                <div className="text-[14px] font-medium text-[#17191C]">
                  WhatsApp Web no está iniciado
                </div>
                <p className="text-[12.5px] text-[#4B525E] max-w-sm">
                  Haz clic en el botón para iniciar `whatsapp-web.js` y generar el código QR para
                  vincular tu teléfono.
                </p>
                <button
                  type="button"
                  disabled={busyWa}
                  onClick={handleConnect}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[7px] bg-[#157347] hover:bg-[#115E3A] text-white text-[13px] font-medium cursor-pointer disabled:opacity-50"
                >
                  <QrCode className="w-4 h-4" />
                  Conectar WhatsApp y generar QR
                </button>
              </div>
            )}
          </div>

          {/* Live test sender when connected */}
          {waStatus === 'ready' && (
            <div className="p-4 rounded-[10px] bg-[#FAF9F6] border border-[#E2E0D8] space-y-2.5">
              <div className="text-[13px] font-semibold text-[#17191C]">
                Enviar WhatsApp de prueba a un contacto real
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <select
                  value={testContactId}
                  onChange={(e) => setTestContactId(e.target.value)}
                  className="sm:col-span-5 h-9 px-2.5 rounded-[7px] border border-[#E2E0D8] bg-white text-[12.5px]"
                >
                  {contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} — {c.role} ({c.phone})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={testMsg}
                  onChange={(e) => setTestMsg(e.target.value)}
                  className="sm:col-span-5 h-9 px-2.5 rounded-[7px] border border-[#E2E0D8] bg-white text-[12.5px]"
                />
                <button
                  type="button"
                  disabled={busyWa}
                  onClick={handleSendTest}
                  className="sm:col-span-2 h-9 rounded-[7px] bg-[#132347] hover:bg-[#1C3263] text-white text-[12.5px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Enviar
                </button>
              </div>
              {testFeedback && (
                <div className="text-[12px] text-[#157347] font-medium">{testFeedback}</div>
              )}
            </div>
          )}

          {/* Recent WhatsApp log */}
          {wa && wa.recentMessages.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-[#E2E0D8]">
              <div className="flex items-center justify-between text-[12.5px] font-semibold text-[#17191C]">
                <span>Mensajes recientes ({wa.recentMessages.length})</span>
                <button
                  type="button"
                  onClick={fetchWa}
                  className="inline-flex items-center gap-1 text-[11.5px] text-[#1C3D8C] cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Actualizar
                </button>
              </div>
              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {wa.recentMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`p-2.5 rounded-[8px] text-[12px] border ${
                      m.direction === 'inbound'
                        ? 'bg-[#EDF7F1] border-[#B7E1C8]'
                        : 'bg-[#FAF9F6] border-[#E2E0D8]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] text-[#6B7280]">
                      <span className="font-semibold text-[#17191C]">
                        {m.direction === 'inbound' ? '← Recibido de' : '→ Enviado a'}{' '}
                        {m.contactName || m.phone}
                      </span>
                      <span>
                        {new Date(m.timestamp).toLocaleTimeString('es-CL', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <div className="text-[#17191C] mt-0.5">{m.text}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Column: .env Integrations + AI Learned Templates */}
        <div className="lg:col-span-5 space-y-5">
          <div className="p-5 rounded-[12px] bg-white border border-[#E2E0D8] space-y-3">
            <h2 className="text-[15px] font-semibold text-[#17191C]">
              Integraciones activas (.env)
            </h2>
            <div className="space-y-2 text-[12.5px]">
              <div className="flex items-center justify-between p-2.5 rounded-[8px] bg-[#FAF9F6] border border-[#E2E0D8]">
                <span className="inline-flex items-center gap-2 font-medium text-[#17191C]">
                  <Database className="w-4 h-4 text-[#157347]" />
                  Base de Datos
                </span>
                <span
                  className={
                    health?.database?.connected ? 'text-[#157347] font-semibold' : 'text-[#B84A0E]'
                  }
                >
                  {health?.database?.connected ? 'PostgreSQL Online' : 'JSON Local (Fallback)'}
                </span>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-[8px] bg-[#FAF9F6] border border-[#E2E0D8]">
                <span className="inline-flex items-center gap-2 font-medium text-[#17191C]">
                  <Database className="w-4 h-4 text-[#1C3D8C]" />
                  Cordillera ERP
                </span>
                <span className={erp.online ? 'text-[#157347] font-semibold' : 'text-[#B42318]'}>
                  {erp.online ? 'Online (:3910)' : 'Offline'}
                </span>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-[8px] bg-[#FAF9F6] border border-[#E2E0D8]">
                <span className="inline-flex items-center gap-2 font-medium text-[#17191C]">
                  <PhoneCall className="w-4 h-4 text-[#1C3D8C]" />
                  Twilio Voz
                </span>
                <span
                  className={
                    integrations.twilioConfigured ? 'text-[#157347] font-semibold' : 'text-[#6B7280]'
                  }
                >
                  {integrations.twilioConfigured ? integrations.twilioPhoneNumber : 'Sin configurar'}
                </span>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-[8px] bg-[#FAF9F6] border border-[#E2E0D8]">
                <span className="inline-flex items-center gap-2 font-medium text-[#17191C]">
                  <Sparkles className="w-4 h-4 text-[#1C3D8C]" />
                  OpenAI
                </span>
                <span
                  className={
                    integrations.openaiConfigured ? 'text-[#157347] font-semibold' : 'text-[#6B7280]'
                  }
                >
                  {integrations.openaiConfigured ? integrations.openaiModel : 'Modo reglas'}
                </span>
              </div>
              {health?.scheduler && (
                <div className="p-2.5 rounded-[8px] bg-[#FAF9F6] border border-[#E2E0D8] flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-[#17191C]">
                      Scheduler Servidor ({health.scheduler.running ? 'Activo' : 'Inactivo'})
                    </div>
                    <div className="text-[11px] text-[#6B7280]">
                      Horario laboral ({health.scheduler.businessHours.startHour}:00–
                      {health.scheduler.businessHours.endHour}:00)
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleBusinessHours}
                    className={`h-7 px-2.5 rounded-[6px] text-[11.5px] font-semibold border cursor-pointer ${
                      health.scheduler.businessHours.enabled
                        ? 'bg-[#EDF7F1] border-[#B7E1C8] text-[#157347]'
                        : 'bg-white border-[#C8C5BA] text-[#4B525E]'
                    }`}
                  >
                    {health.scheduler.businessHours.enabled ? 'Estricto ON' : '24/7 (Demo)'}
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="p-5 rounded-[12px] bg-white border border-[#E2E0D8] space-y-3">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4.5 h-4.5 text-[#B84A0E]" />
              <h2 className="text-[15px] font-semibold text-[#17191C]">
                Aprendizaje de Restricciones IA ({learnedTemplates.length})
              </h2>
            </div>
            <p className="text-[12.5px] text-[#4B525E]">
              Cada vez que el equipo agrega una restricción faltante (ej. partida de arquitectura),
              Dextraba la guarda aquí para sugerirla automáticamente en futuras semanas.
            </p>
            <div className="space-y-2">
              {learnedTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="p-3 rounded-[8px] bg-[#FDF3EC]/60 border border-[#F5CBB0] text-[12.5px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-white border border-[#F5CBB0] text-[#B84A0E]">
                      Partida: {tpl.taskKeyword}
                    </span>
                    <span className="text-[11px] text-[#6B7280] capitalize">{tpl.category}</span>
                  </div>
                  <div className="text-[#17191C] font-medium mt-1.5">{tpl.label}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
